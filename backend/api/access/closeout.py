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
from api.cart.credential import create_cart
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
from api.opaque import new_secret
from api.orders.exceptions import TrackingUnavailable
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    anonymous_order_submission,
    order_line,
    order_submission,
    shopper_order,
)
from api.orders.service import read_tracked_order, verify_tracking_binding
from api.orders.tracking_credential import (
    ConfirmationReplay,
    tracking_verifier,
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

    async def verify_pilot_boundary(self, database: AsyncSession) -> bool:
        """Match the connected store to the isolated pilot inventory."""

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
        """Verify mixed scope, old order reads and saved tracking links.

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
    PurgeTarget(table) for table in (
        order_submission, order_line, shopper_order,
    )
)
_ANONYMOUS_TARGETS = tuple(PurgeTarget(table) for table in (
    anonymous_order_submission, anonymous_order_line, anonymous_order,
    anonymous_checkout_quote, anonymous_cart_item, anonymous_cart,
))
_AUDIT_TARGET = PurgeTarget(
    admin_audit, admin_audit.c.resource_type == "order",
)
_LEGACY_TARGETS = (
    *_ORDER_TARGETS, *_CART_TARGETS, *_ACCESS_TARGETS, PurgeTarget(invite),
)
_ANONYMOUS_TABLES = frozenset(
    target.table.name for target in _ANONYMOUS_TARGETS
)
_BUILTIN_TABLES = _ANONYMOUS_TABLES | {
    target.table.name for target in (_AUDIT_TARGET, *_LEGACY_TARGETS)
}


def _database_tables(connection: Connection) -> set[str]:
    return set(inspect(connection).get_table_names()) - {"alembic_version"}


async def _read_inventory(database: AsyncSession) -> set[str]:
    connection = await database.connection()
    return await connection.run_sync(_database_tables)


def _check_inventory(
    actual: set[str], targets: tuple[PurgeTarget, ...],
    non_participant_tables: frozenset[str],
) -> None:
    names = {target.table.name for target in targets}
    if (
        len(names) != len(targets)
        or names & non_participant_tables
        or any(target.table.schema is not None for target in targets)
    ):
        raise CloseoutError("Invalid primary store inventory.")
    if actual != names | non_participant_tables:
        raise CloseoutError("Incomplete primary store inventory.")


def _pilot_targets(
    actual: set[str], feature_targets: tuple[PurgeTarget, ...],
    non_participant_tables: frozenset[str], *, restored: bool,
) -> tuple[PurgeTarget, ...]:
    if (
        _BUILTIN_TABLES & non_participant_tables
        or any(target.table.name in _BUILTIN_TABLES
               for target in feature_targets)
    ):
        raise CloseoutError("Cannot override built-in purge targets.")
    if not _ANONYMOUS_TABLES <= actual and not (
        restored and invite.name in actual and not actual & _ANONYMOUS_TABLES
    ):
        raise CloseoutError("Incomplete anonymous commerce inventory.")
    targets = (
        *feature_targets,
        *(target for target in (
            _AUDIT_TARGET, *_ANONYMOUS_TARGETS, *_LEGACY_TARGETS,
        ) if target.table.name in actual),
    )
    _check_inventory(actual, targets, non_participant_tables)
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

    phase = "access isolation"
    try:
        await controls.isolate()
        if await controls.is_isolated() is not True:
            raise CloseoutError

        phase = "primary inventory and pilot boundary"
        async with sessions() as database:
            if await controls.verify_pilot_boundary(database) is not True:
                raise CloseoutError
            inventory = await _read_inventory(database)
            targets = _pilot_targets(
                inventory, feature_targets, non_participant_tables,
                restored=restored,
            )

        phase = "closure marker"
        if not restored:
            await controls.write_closure_marker()
        if await controls.has_closure_marker() is not True:
            raise CloseoutError

        phase = "backup restriction"
        await controls.restrict_backups()
        if not isinstance(await controls.verify_backups(), BackupStatus):
            raise CloseoutError

        phase = "legacy credential revocation"
        async with sessions.begin() as database:
            now = int(time())
            for table in (invite, session, shopper_link):
                if table.name not in inventory:
                    continue
                await database.execute(
                    update(table)
                    .where(table.c.revoked_at.is_(None))
                    .values(revoked_at=now)
                )

        for store in ExternalStore:
            phase = f"{store.value} purge"
            if store is ExternalStore.EMAIL_PROVIDER:
                phase = "email_provider presence verification"
                if await controls.verify_absence(store) is True:
                    continue
                phase = f"{store.value} purge"
            await controls.purge(store)

        phase = "primary purge"
        async with sessions.begin() as database:
            for target in targets:
                await database.execute(target.delete_statement())

        phase = "primary retrieval verification"
        async with sessions() as database:
            _check_inventory(
                await _read_inventory(database), targets,
                non_participant_tables,
            )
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
    def __init__(
        self, session_secret: str | None = None,
        link_secret: str | None = None, *,
        tracking_probe: tuple[str, str] | None = None,
    ) -> None:
        self.isolated = False
        self.marker = False
        self.stores = dict.fromkeys(ExternalStore, "participant@example.test")
        self.backups_restricted = False
        self.session_secret = session_secret
        self.link_secret = link_secret
        self.tracking_probe = tracking_probe

    async def isolate(self) -> None:
        self.isolated = True

    async def is_isolated(self) -> bool:
        return self.isolated

    async def verify_pilot_boundary(self, database: AsyncSession) -> bool:
        url = database.get_bind().engine.url
        return (
            url.get_backend_name() == "sqlite" and url.database == ":memory:"
        )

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
        if self.tracking_probe is not None:
            order_id, credential = self.tracking_probe
            remaining = await database.scalar(
                select(anonymous_order.c.id)
                .where(anonymous_order.c.id == order_id)
            )
            if await _opens_tracking_link(database, order_id, credential):
                return False
            if remaining is not None:
                return False
        if self.session_secret is not None and await find_session(
            database, self.session_secret,
        ) is not None:
            return False
        return self.link_secret is None or await redeem_link(
            database, self.link_secret,
        ) is None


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


async def _opens_tracking_link(
    database: AsyncSession, order_id: str, credential: str,
) -> bool:
    try:
        binding = await verify_tracking_binding(database, order_id, credential)
        await read_tracked_order(database, binding)
    except TrackingUnavailable:
        return False
    return True


async def _seed_synthetic_order(database: AsyncSession) -> tuple[str, str]:
    cart_id, _ = await create_cart(database)
    order_id = "synthetic-order"
    credential = new_secret()
    details = {
        "customer_name": "Fictional Shopper", "street": "1 Test Road",
        "city": "Example", "postal_code": "00000",
    }
    await database.execute(anonymous_order.insert().values(
        id=order_id, cart_id=cart_id, status="Placed", currency="USD",
        tracking_verifier=tracking_verifier(order_id, credential),
        fictional_details=details, subtotal_minor=500, discount_minor=0,
        total_minor=500,
    ))
    await database.execute(anonymous_order_line.insert().values(
        order_id=order_id, product_id="synthetic-laptop",
        name="Synthetic laptop", quantity=1, unit_price_minor=500,
    ))
    key_hash, request_hash = "a" * 64, "b" * 64
    replay = ConfirmationReplay(
        cart_id, key_hash, request_hash, order_id, allow_preview_key=True,
    )
    link = f"/orders/{order_id}#credential={credential}"
    await database.execute(anonymous_order_submission.insert().values(
        cart_id=cart_id, key_hash=key_hash, request_hash=request_hash,
        order_id=order_id, confirmation_ciphertext=replay.seal(link.encode()),
    ))
    open_cart_id, _ = await create_cart(database)
    await database.execute(anonymous_cart_item.insert().values(
        cart_id=open_cart_id, product_id="synthetic-laptop", quantity=1,
    ))
    await database.execute(anonymous_checkout_quote.insert().values(
        cart_id=open_cart_id, revision=0,
        reference_hash="c" * 64, review_hash="d" * 64,
    ))
    return order_id, credential


async def _copy_synthetic_orders(
    source: AsyncSession, destination: AsyncSession,
) -> None:
    for target in reversed(_ANONYMOUS_TARGETS):
        rows = (await source.execute(select(target.table))).mappings().all()
        if rows:
            await destination.execute(
                target.table.insert(), [dict(row) for row in rows],
            )


async def _synthetic_closeout() -> CloseoutEvidence:
    settings = Settings(
        database_mode="local",
        database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
    )
    engine = build_engine(settings)
    restore_engine = build_engine(settings)
    sessions = async_sessionmaker(engine)
    restore_sessions = async_sessionmaker(restore_engine)
    try:
        for isolated_engine in (engine, restore_engine):
            async with isolated_engine.begin() as connection:
                await connection.run_sync(
                    anonymous_order.metadata.create_all,
                    tables=[target.table for target in _ANONYMOUS_TARGETS],
                )
        async with sessions.begin() as database:
            tracking_probe = await _seed_synthetic_order(database)
        async with sessions() as source, restore_sessions.begin() as copy:
            await _copy_synthetic_orders(source, copy)

        controls = _SyntheticControls(tracking_probe=tracking_probe)
        restore_controls = _SyntheticControls(tracking_probe=tracking_probe)
        controls.stores.pop(ExternalStore.EMAIL_PROVIDER)
        restore_controls.stores = controls.stores.copy()
        async with sessions() as database:
            if not await _opens_tracking_link(database, *tracking_probe):
                raise CloseoutError("Synthetic pilot did not contain a link.")
        await run_closeout(sessions, controls, evaluation_signed_off=True)

        restore_controls.marker = await controls.has_closure_marker()
        async with restore_sessions() as database:
            if not await _opens_tracking_link(database, *tracking_probe):
                raise CloseoutError("No working link in synthetic restore.")
        return await run_closeout(
            restore_sessions, restore_controls, evaluation_signed_off=True,
            restored=True,
        )
    finally:
        await restore_engine.dispose()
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
