"""Coordinate authorized pilot closeout outside the serving application."""

import argparse
import asyncio
import json
from dataclasses import dataclass
from enum import StrEnum
from time import time
from typing import Protocol

from cryptography.fernet import Fernet
from pydantic import SecretStr
from sqlalchemy import (
    Delete,
    Select,
    Table,
    delete,
    exists,
    inspect,
    select,
    update,
)
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from api.access.guards import Identity
from api.access.models import (
    federation_flow,
    invite,
    link_delivery_job,
    session,
    shopper_link,
)
from api.access.service import (
    create_session,
    find_session,
    issue_link,
    provision_invite,
    redeem_link,
)
from api.admin.audit import admin_audit
from api.cart.models import (
    anonymous_cart,
    anonymous_cart_item,
    anonymous_checkout_quote,
    cart,
    cart_item,
    checkout_quote,
)
from api.config import Settings
from api.db import build_engine
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    anonymous_order_submission,
    order_line,
    order_submission,
    shopper_order,
)


class CloseoutError(RuntimeError):
    """Report a failed phase without disclosing participant data."""


class ExternalStore(StrEnum):
    """Identify inventory categories without exposing store contents."""

    EMAIL_PROVIDER = "email_provider"
    LOGS_AND_TRACES = "logs_and_traces"
    EXPORTS = "exports"
    EVALUATION = "evaluation"
    RESTRICTED_AUDIT = "restricted_audit"


class BackupStatus(StrEnum):
    """Represent independently checked backup disposition."""

    RESTRICTED_PENDING_EXPIRY = "restricted_pending_expiry"
    EXPIRED_OR_ABSENT = "expired_or_absent"


class CloseoutControls(Protocol):
    """Connect trusted operator actions and independent verifier probes."""

    async def isolate(self) -> None:
        """Block serving traffic and drain every writer and sender."""

    async def is_isolated(self) -> bool:
        """Verify isolation, including from managed jobs and queues."""

    async def write_closure_marker(self) -> None:
        """Persist a pilot closure marker outside all restored stores."""

    async def has_closure_marker(self) -> bool:
        """Read the durable marker from the external control plane."""

    async def restrict_backups(self) -> None:
        """Restrict pre-purge copies and track their approved expiry."""

    async def verify_backups(self) -> BackupStatus:
        """Check restrictions, expiry deadlines and completed expiry."""

    async def purge(self, store: ExternalStore) -> None:
        """Remove participant records, linkage and unapproved extracts."""

    async def verify_absence(self, store: ExternalStore) -> bool:
        """Probe retrieval independently of the deletion operation."""

    async def verify_primary(self, database: AsyncSession) -> bool:
        """Verify mixed-table scope and probe access and commerce reads.

        Use the committed store, not the delete filters or results. Use
        isolated read paths and leave no probe data committed.
        """


@dataclass(frozen=True, slots=True)
class PurgeTarget:
    """Register a participant-only table or a mixed table's row filter."""

    table: Table
    participant_rows: ColumnElement[bool] | None = None

    def delete_statement(self) -> Delete:
        """Delete only the rows assigned to pilot closeout."""
        statement = delete(self.table)
        if self.participant_rows is not None:
            statement = statement.where(self.participant_rows)
        return statement


def _has_rows(target: PurgeTarget) -> Select[tuple[bool]]:
    query = select(1).select_from(target.table)
    if target.participant_rows is not None:
        query = query.where(target.participant_rows)
    return select(exists(query))


@dataclass(frozen=True, slots=True)
class CloseoutEvidence:
    """Retain only fixed check names and non-identifying outcomes."""

    checks_passed: tuple[str, ...]
    backup_status: BackupStatus
    restored_copy_verified: bool


_ACCESS_TARGETS = tuple(
    PurgeTarget(table)
    for table in (link_delivery_job, shopper_link, session, federation_flow)
)
_CART_TARGETS = tuple(
    PurgeTarget(table) for table in (checkout_quote, cart_item, cart)
)
_ORDER_TARGETS = tuple(
    PurgeTarget(table) for table in (order_submission, order_line, shopper_order)
)
_ANONYMOUS_TARGETS = tuple(PurgeTarget(table) for table in (
    anonymous_order_submission, anonymous_order_line, anonymous_order,
    anonymous_checkout_quote, anonymous_cart_item, anonymous_cart,
))
_ANONYMOUS_TABLES = frozenset(
    target.table.name for target in _ANONYMOUS_TARGETS
)
_AUDIT_TARGET = PurgeTarget(admin_audit, admin_audit.c.resource_type == "order")


def _database_tables(connection: Connection) -> set[str]:
    return set(inspect(connection).get_table_names()) - {"alembic_version"}


async def _check_inventory(
    database: AsyncSession,
    targets: tuple[PurgeTarget, ...],
    non_participant_tables: frozenset[str],
    *, include_anonymous_if_present: bool = False,
) -> tuple[PurgeTarget, ...]:
    connection = await database.connection()
    actual = await connection.run_sync(_database_tables)
    if include_anonymous_if_present and actual & _ANONYMOUS_TABLES:
        targets = (*_ANONYMOUS_TARGETS, *targets)
    names = {target.table.name for target in targets}
    if (
        len(names) != len(targets)
        or names & non_participant_tables
        or any(target.table.schema is not None for target in targets)
    ):
        raise CloseoutError("Invalid primary store inventory.")
    if actual != names | non_participant_tables:
        raise CloseoutError("Incomplete primary store inventory.")
    return targets


async def run_closeout(
    sessions: async_sessionmaker[AsyncSession],
    controls: CloseoutControls,
    *,
    evaluation_signed_off: bool,
    feature_targets: tuple[PurgeTarget, ...] = (),
    non_participant_tables: frozenset[str] = frozenset(),
    restored: bool = False,
) -> CloseoutEvidence:
    """Purge an isolated pilot store and verify it without reopening it.

    Call only from the authorized operator workflow. Register feature
    targets child-first; the invite directory is always deleted last.
    The caller must keep the isolation gate in place on failure.
    """
    if evaluation_signed_off is not True:
        raise CloseoutError("Authorized evaluation sign-off required.")

    targets = (
        *feature_targets, _AUDIT_TARGET, *_ORDER_TARGETS, *_CART_TARGETS,
        *_ACCESS_TARGETS,
        PurgeTarget(invite),
    )
    phase = "access isolation"
    try:
        await controls.isolate()
        if await controls.is_isolated() is not True:
            raise CloseoutError

        phase = "closure marker"
        if not restored:
            await controls.write_closure_marker()
        if await controls.has_closure_marker() is not True:
            raise CloseoutError

        phase = "backup restriction"
        await controls.restrict_backups()
        if not isinstance(await controls.verify_backups(), BackupStatus):
            raise CloseoutError

        phase = "primary inventory and credential revocation"
        async with sessions.begin() as database:
            targets = await _check_inventory(
                database, targets, non_participant_tables,
                include_anonymous_if_present=True,
            )
            now = int(time())
            for table in (invite, session, shopper_link):
                await database.execute(
                    update(table)
                    .where(table.c.revoked_at.is_(None))
                    .values(revoked_at=now)
                )

        for store in ExternalStore:
            phase = f"{store.value} purge"
            await controls.purge(store)

        phase = "primary purge"
        async with sessions.begin() as database:
            for target in targets:
                await database.execute(target.delete_statement())

        phase = "primary retrieval verification"
        async with sessions() as database:
            await _check_inventory(database, targets, non_participant_tables)
            for target in targets:
                if await database.scalar(_has_rows(target)):
                    raise CloseoutError
            if await controls.verify_primary(database) is not True:
                raise CloseoutError

        for store in ExternalStore:
            phase = f"{store.value} retrieval verification"
            if await controls.verify_absence(store) is not True:
                raise CloseoutError

        phase = "backup verification"
        backups = await controls.verify_backups()
        if not isinstance(backups, BackupStatus):
            raise CloseoutError

        phase = "isolation and marker verification"
        if (
            await controls.is_isolated() is not True
            or await controls.has_closure_marker() is not True
        ):
            raise CloseoutError
    except (CloseoutError, OSError, SQLAlchemyError):
        raise CloseoutError(f"Closeout failed: {phase}.") from None

    return CloseoutEvidence(
        checks_passed=(
            "access_isolated", "closure_marker", "primary_store",
            *(store.value for store in ExternalStore), "backups",
        ),
        backup_status=backups,
        restored_copy_verified=restored,
    )


class _SyntheticControls:
    def __init__(self, session_secret: str, link_secret: str) -> None:
        self.isolated = False
        self.marker = False
        self.stores = dict.fromkeys(ExternalStore, "participant@example.test")
        self.backups_restricted = False
        self.session_secret = session_secret
        self.link_secret = link_secret

    async def isolate(self) -> None:
        self.isolated = True

    async def is_isolated(self) -> bool:
        return self.isolated

    async def write_closure_marker(self) -> None:
        self.marker = True

    async def has_closure_marker(self) -> bool:
        return self.marker

    async def restrict_backups(self) -> None:
        self.backups_restricted = True

    async def verify_backups(self) -> BackupStatus:
        if not self.backups_restricted:
            raise CloseoutError
        return BackupStatus.RESTRICTED_PENDING_EXPIRY

    async def purge(self, store: ExternalStore) -> None:
        self.stores.pop(store, None)

    async def verify_absence(self, store: ExternalStore) -> bool:
        return store not in self.stores

    async def verify_primary(self, database: AsyncSession) -> bool:
        return (
            await find_session(database, self.session_secret) is None
            and await redeem_link(database, self.link_secret) is None
        )


async def _seed_synthetic_access(
    database: AsyncSession, recipient: str,
) -> tuple[str, str, str]:
    shopper_id = await provision_invite(database, recipient)
    session_secret = await create_session(
        database, Identity("shopper", shopper_id=shopper_id), None, 900,
    )
    cipher = Fernet(Fernet.generate_key())
    await issue_link(
        database, recipient, 900, link_base="https://pilot.example",
        cipher=cipher,
    )
    encrypted_url = (await database.execute(
        select(link_delivery_job.c.encrypted_url),
    )).scalar_one()
    link_secret = cipher.decrypt(encrypted_url).decode().split("#", 1)[1]
    return shopper_id, session_secret, link_secret


async def _synthetic_closeout() -> CloseoutEvidence:
    settings = Settings(
        database_mode="local",
        database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
    )
    engine = build_engine(settings)
    sessions = async_sessionmaker(engine)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(
                invite.metadata.create_all, tables=[
                    invite, *(target.table for target in _ACCESS_TARGETS),
                    *(target.table for target in _CART_TARGETS),
                    *(target.table for target in _ORDER_TARGETS),
                    _AUDIT_TARGET.table,
                ],
            )
        async with sessions.begin() as database:
            _, session_secret, link_secret = await _seed_synthetic_access(
                database, "participant@example.test",
            )
        return await run_closeout(
            sessions, _SyntheticControls(session_secret, link_secret),
            evaluation_signed_off=True,
        )
    finally:
        await engine.dispose()


def main() -> None:
    """Print only non-identifying evidence for the synthetic exercise."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--synthetic", action="store_true", required=True)
    parser.parse_args()
    evidence = asyncio.run(_synthetic_closeout())
    print(json.dumps({
        "mode": "synthetic",
        "checks_passed": evidence.checks_passed,
        "backup_status": evidence.backup_status,
        "restored_copy_verified": evidence.restored_copy_verified,
    }))


if __name__ == "__main__":
    main()
