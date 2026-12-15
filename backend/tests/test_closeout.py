"""Exercise pilot closeout against real SQLite tables and fake controls."""

import json
from dataclasses import asdict
from unittest import IsolatedAsyncioTestCase

from pydantic import SecretStr
from sqlalchemy import Column, ForeignKey, MetaData, String, Table, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.closeout import (
    BackupStatus,
    CloseoutError,
    ExternalStore,
    PurgeTarget,
    _seed_synthetic_access,
    _SyntheticControls,
    run_closeout,
)
from api.access.models import invite, link_delivery_job, metadata, shopper_link
from api.access.service import find_session
from api.config import Settings
from api.db import build_engine

_EMAIL = "closeout-fixture@example.test"
_ORDER = "fictional-order-key"
_FEATURE_SCHEMA = MetaData()
_ORDER_TABLE = Table(
    "synthetic_order",
    _FEATURE_SCHEMA,
    Column("order_key", String, primary_key=True),
    Column("shopper_id", String, ForeignKey(invite.c.shopper_id)),
)
_SNAPSHOT_TABLE = Table(
    "synthetic_snapshot",
    _FEATURE_SCHEMA,
    Column(
        "order_key", String, ForeignKey(_ORDER_TABLE.c.order_key),
        primary_key=True,
    ),
)
_FEATURE_TARGETS = (PurgeTarget(_SNAPSHOT_TABLE), PurgeTarget(_ORDER_TABLE))


class _CommerceControls(_SyntheticControls):
    async def verify_primary(self, database: AsyncSession) -> bool:
        if not await super().verify_primary(database):
            return False
        for table in (_ORDER_TABLE, _SNAPSHOT_TABLE):
            found = await database.scalar(
                select(table.c.order_key).where(table.c.order_key == _ORDER)
            )
            if found is not None:
                return False
        return True


class _ResidualEvaluation(_CommerceControls):
    async def purge(self, store: ExternalStore) -> None:
        if store is not ExternalStore.EVALUATION:
            await super().purge(store)


class TestCloseout(IsolatedAsyncioTestCase):
    """Check evidence, registration, and the isolated restore gate."""

    async def asyncSetUp(self) -> None:
        engine = build_engine(Settings(
            database_mode="local",
            database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
        ))
        self.addAsyncCleanup(engine.dispose)
        self.sessions = async_sessionmaker(engine)
        async with engine.begin() as connection:
            await connection.run_sync(metadata.create_all)
            await connection.run_sync(_FEATURE_SCHEMA.create_all)
        async with self.sessions.begin() as database:
            self.shopper_id, self.secret, self.link_secret = (
                await _seed_synthetic_access(database, _EMAIL)
            )
            await database.execute(_ORDER_TABLE.insert().values(
                order_key=_ORDER, shopper_id=self.shopper_id,
            ))
            await database.execute(_SNAPSHOT_TABLE.insert().values(
                order_key=_ORDER,
            ))
        self.controls = _CommerceControls(self.secret, self.link_secret)

    async def test_closeout_returns_only_fixed_evidence(self) -> None:
        """Run fde170a01c1c40b1b40bfb368adfda85, TASK-003, AC-005.

        Verify linked records are gone and evidence contains no identifiers.
        """
        controls = self.controls
        controls.stores[ExternalStore.EVALUATION] = self.shopper_id
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))

        evidence = await run_closeout(
            self.sessions, controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS,
        )

        async with self.sessions() as database:
            self.assertIsNone(await find_session(database, self.secret))
            for table in (
                invite, shopper_link, link_delivery_job, _ORDER_TABLE,
                _SNAPSHOT_TABLE,
            ):
                remaining = await database.scalar(select(1).select_from(table))
                self.assertIsNone(remaining)
        self.assertFalse(controls.stores)
        self.assertTrue(controls.marker and controls.isolated)
        self.assertEqual(asdict(evidence), {
            "checks_passed": (
                "access_isolated", "closure_marker", "primary_store",
                "email_provider", "logs_and_traces", "exports", "evaluation",
                "restricted_audit", "backups",
            ),
            "backup_status": BackupStatus.RESTRICTED_PENDING_EXPIRY,
            "restored_copy_verified": False,
        })
        serialized = json.dumps(asdict(evidence))
        for private_value in (
            _EMAIL, self.secret, self.link_secret, self.shopper_id, _ORDER,
        ):
            self.assertNotIn(private_value, serialized)

    async def test_restore_requires_existing_marker(self) -> None:
        controls = self.controls
        with self.assertRaisesRegex(CloseoutError, "closure marker"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                feature_targets=_FEATURE_TARGETS, restored=True,
            )
        self.assertTrue(controls.isolated and not controls.marker)
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))

        controls.marker = True
        evidence = await run_closeout(
            self.sessions, controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS, restored=True,
        )
        self.assertTrue(evidence.restored_copy_verified and controls.isolated)
        async with self.sessions() as database:
            self.assertIsNone(await find_session(database, self.secret))

    async def test_unregistered_store_blocks_closeout(self) -> None:
        controls = self.controls
        with self.assertRaisesRegex(CloseoutError, "primary inventory"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
            )
        self.assertTrue(controls.isolated)
        self.assertIn(ExternalStore.EVALUATION, controls.stores)

    async def test_residual_evaluation_cannot_pass_verification(self) -> None:
        controls = _ResidualEvaluation(self.secret, self.link_secret)
        with self.assertRaisesRegex(CloseoutError, "evaluation retrieval"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                feature_targets=_FEATURE_TARGETS,
            )
        self.assertTrue(controls.isolated)
        self.assertIn(ExternalStore.EVALUATION, controls.stores)

    async def test_missing_signoff_leaves_pilot_unchanged(self) -> None:
        controls = self.controls
        with self.assertRaisesRegex(CloseoutError, "sign-off required"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=False,
                feature_targets=_FEATURE_TARGETS,
            )
        self.assertFalse(controls.isolated or controls.marker)

    async def test_incomplete_mixed_purge_cannot_verify_restore(self) -> None:
        """Task TASK-003, AC-005, run fde170a01c1c40b1b40bfb368adfda85.

        Reject restore verification if a mixed-table order survives purge.
        """
        mixed_orders = Table(
            "mixed_orders", MetaData(),
            Column("order_key", String, primary_key=True),
            Column("source", String, nullable=False),
        )

        class _MixedControls(_CommerceControls):
            async def verify_primary(self, database: AsyncSession) -> bool:
                if not await super().verify_primary(database):
                    return False
                found = await database.scalar(
                    select(mixed_orders.c.order_key)
                    .where(mixed_orders.c.order_key == _ORDER)
                )
                return found is None

        async with self.sessions.begin() as database:
            connection = await database.connection()
            await connection.run_sync(mixed_orders.create)
            await database.execute(mixed_orders.insert().values(
                order_key=_ORDER, source="pilot_import",
            ))

        controls = _MixedControls(self.secret, self.link_secret)
        controls.marker = True
        incomplete = PurgeTarget(
            mixed_orders, mixed_orders.c.source == "pilot",
        )
        with self.assertRaisesRegex(CloseoutError, "primary retrieval"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                feature_targets=(*_FEATURE_TARGETS, incomplete), restored=True,
            )

        self.assertTrue(controls.isolated)
        async with self.sessions() as database:
            self.assertEqual(
                await database.scalar(select(mixed_orders.c.order_key)),
                _ORDER,
            )
