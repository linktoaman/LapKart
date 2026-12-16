"""Exercise pilot closeout against real SQLite tables and fake controls."""

import json
from collections.abc import AsyncIterator
from dataclasses import asdict
from unittest import IsolatedAsyncioTestCase

from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import Column, ForeignKey, MetaData, String, Table, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import Response
from starlette.routing import Route

from api.access.closeout import (
    _ANONYMOUS_TARGETS,
    BackupStatus,
    CloseoutError,
    ExternalStore,
    PurgeTarget,
    _copy_synthetic_orders,
    _seed_synthetic_access,
    _seed_synthetic_order,
    _SyntheticControls,
    run_closeout,
)
from api.access.models import invite, link_delivery_job, metadata, shopper_link
from api.access.service import find_session
from api.admin.audit import admin_audit, append_event
from api.cart.credential import create_cart
from api.cart.models import anonymous_cart
from api.catalog.models import (
    image,
    offer,
    offer_product,
    popular_brand,
    product,
)
from api.config import Settings
from api.db import build_engine, unit_of_work
from api.main import create_app
from api.orders.models import anonymous_order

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
_CATALOG_TABLES = frozenset(
    table.name
    for table in (product, image, popular_brand, offer, offer_product)
)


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


class _RestoreControls(_CommerceControls):
    def __init__(self, session_secret: str, link_secret: str) -> None:
        super().__init__(session_secret, link_secret)
        self.marker_writes = 0
        self.checkpoints: list[tuple[str, int]] = []
        self.service_requests = 0
        app = Starlette(routes=[Route("/probe", self._serve_probe)])
        self.client = AsyncClient(
            transport=ASGITransport(app=app), base_url="https://restore.test"
        )

    async def _serve_probe(self, _request: Request) -> Response:
        if self.isolated:
            return Response(status_code=503)
        self.service_requests += 1
        return Response(status_code=204)

    async def probe_service(self) -> int:
        return (await self.client.get("/probe")).status_code

    async def _checkpoint(self, phase: str) -> None:
        self.checkpoints.append((phase, await self.probe_service()))

    async def write_closure_marker(self) -> None:
        self.marker_writes += 1
        await super().write_closure_marker()

    async def purge(self, store: ExternalStore) -> None:
        await self._checkpoint(f"purge:{store.value}")
        await super().purge(store)

    async def verify_primary(self, database: AsyncSession) -> bool:
        await self._checkpoint("verify:primary")
        return await super().verify_primary(database)

    async def verify_absence(self, store: ExternalStore) -> bool:
        await self._checkpoint(f"verify:{store.value}")
        return await super().verify_absence(store)

    async def verify_backups(self) -> BackupStatus:
        await self._checkpoint("verify:backups")
        return await super().verify_backups()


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
            await connection.execute(product.insert().values(
                id="retailer-laptop", type="laptop", name="Retailer laptop",
                price_minor=500, currency="USD",
            ))
        await self._seed_snapshot()
        self.controls = _CommerceControls(self.secret, self.link_secret)

    async def _seed_snapshot(self) -> None:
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

    async def test_closeout_returns_only_fixed_evidence(self) -> None:
        """Run fde170a01c1c40b1b40bfb368adfda85, TASK-003, AC-005.

        Verify linked records are gone and evidence contains no identifiers.
        """
        controls = self.controls
        controls.stores[ExternalStore.EVALUATION] = self.shopper_id
        async with self.sessions.begin() as database:
            await create_cart(database)
            await append_event(
                database, actor="staff", resource_type="order",
                resource_id=_ORDER, action="correction",
                before={"status": "Packed"}, after={"status": "Placed"},
                reason="Reversed a premature scan",
            )
            await append_event(
                database, actor="staff", resource_type="product",
                resource_id="retailer-laptop", action="create",
                before=None, after={"version": 1},
            )
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))

        evidence = await run_closeout(
            self.sessions, controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS,
            non_participant_tables=_CATALOG_TABLES,
        )

        async with self.sessions() as database:
            self.assertIsNone(await find_session(database, self.secret))
            self.assertEqual(
                await database.scalar(select(product.c.id)),
                "retailer-laptop",
            )
            for table in (
                invite, shopper_link, link_delivery_job, _ORDER_TABLE,
                _SNAPSHOT_TABLE, anonymous_cart,
            ):
                remaining = await database.scalar(select(1).select_from(table))
                self.assertIsNone(remaining)
            remaining_audit = await database.scalars(
                select(admin_audit.c.resource_type),
            )
            self.assertEqual(remaining_audit.all(), ["product"])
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
                non_participant_tables=_CATALOG_TABLES,
            )
        self.assertTrue(controls.isolated and not controls.marker)
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))

        controls.marker = True
        evidence = await run_closeout(
            self.sessions, controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS, restored=True,
            non_participant_tables=_CATALOG_TABLES,
        )
        self.assertTrue(evidence.restored_copy_verified and controls.isolated)
        async with self.sessions() as database:
            self.assertIsNone(await find_session(database, self.secret))

    async def test_restored_copy_repeats_purge_without_reopening(self) -> None:
        """Keep a reseeded copy isolated through repeat purge and evidence."""
        initial = await run_closeout(
            self.sessions, self.controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS,
            non_participant_tables=_CATALOG_TABLES,
        )
        self.assertFalse(initial.restored_copy_verified)
        self.assertTrue(self.controls.isolated and self.controls.marker)

        await self._seed_snapshot()
        controls = _RestoreControls(self.secret, self.link_secret)
        self.addAsyncCleanup(controls.client.aclose)
        controls.marker = self.controls.marker
        controls.stores[ExternalStore.EVALUATION] = self.shopper_id
        self.assertFalse(controls.isolated)
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))
        self.assertIn(ExternalStore.EVALUATION, controls.stores)

        evidence = await run_closeout(
            self.sessions, controls, evaluation_signed_off=True,
            feature_targets=_FEATURE_TARGETS, restored=True,
            non_participant_tables=_CATALOG_TABLES,
        )
        self.assertEqual(controls.checkpoints, [
            ("verify:backups", 503),
            ("verify:email_provider", 503),
            *((f"purge:{store.value}", 503) for store in ExternalStore),
            ("verify:primary", 503),
            *((f"verify:{store.value}", 503) for store in ExternalStore),
            ("verify:backups", 503),
        ])
        self.assertEqual(controls.marker_writes, 0)
        self.assertTrue(controls.marker)
        self.assertTrue(controls.isolated)
        self.assertFalse(controls.stores)
        self.assertTrue(evidence.restored_copy_verified)
        self.assertEqual(evidence.checks_passed, initial.checks_passed)
        self.assertEqual(evidence.backup_status, initial.backup_status)
        self.assertEqual(await controls.probe_service(), 503)
        self.assertEqual(controls.service_requests, 0)
        async with self.sessions() as database:
            self.assertTrue(await controls.verify_primary(database))

    async def test_saved_tracking_link_fails_after_purge_and_restore(
        self,
    ) -> None:
        """Run e18eb97800aa416c9853515269da6acc, TASK-003, AC-003.

        Reject the same formerly valid link on the primary database and
        a separate pre-purge snapshot after purging both.
        """
        settings = Settings(
            database_mode="local",
            database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
        )
        restore_engine = build_engine(settings)
        self.addAsyncCleanup(restore_engine.dispose)
        restore_sessions = async_sessionmaker(restore_engine)
        async with restore_engine.begin() as connection:
            await connection.run_sync(
                anonymous_order.metadata.create_all,
                tables=[target.table for target in _ANONYMOUS_TARGETS],
            )
        async with self.sessions.begin() as database:
            tracking_probe = await _seed_synthetic_order(database)
        async with self.sessions() as source, restore_sessions.begin() as copy:
            await _copy_synthetic_orders(source, copy)

        application = create_app(settings)
        self.addCleanup(application.dependency_overrides.clear)
        probe_sessions = self.sessions

        async def isolated_probe() -> AsyncIterator[AsyncSession]:
            async with probe_sessions() as database:
                yield database

        application.dependency_overrides[unit_of_work] = isolated_probe
        order_id, credential = tracking_probe
        path = f"/api/v1/orders/{order_id}/tracking"
        headers = {"X-Tracking-Credential": credential}

        primary = self.controls
        primary.tracking_probe = tracking_probe
        restored = _SyntheticControls(tracking_probe=tracking_probe)
        del restored.stores[ExternalStore.EMAIL_PROVIDER]

        async with AsyncClient(
            transport=ASGITransport(app=application),
            base_url="https://closeout.test",
        ) as client:
            response = await client.get(path, headers=headers)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["id"], order_id)
            initial = await run_closeout(
                self.sessions, primary, evaluation_signed_off=True,
                feature_targets=_FEATURE_TARGETS,
                non_participant_tables=_CATALOG_TABLES,
            )
            response = await client.get(path, headers=headers)
            self.assertEqual(response.status_code, 404)
            self.assertFalse(initial.restored_copy_verified)

            probe_sessions = restore_sessions
            restored.marker = primary.marker
            response = await client.get(path, headers=headers)
            self.assertEqual(response.status_code, 200)
            evidence = await run_closeout(
                restore_sessions, restored, evaluation_signed_off=True,
                restored=True,
            )
            response = await client.get(path, headers=headers)
            self.assertEqual(response.status_code, 404)
            self.assertTrue(evidence.restored_copy_verified)
            self.assertTrue(restored.isolated)

        for session_factory in (self.sessions, restore_sessions):
            async with session_factory() as database:
                for target in _ANONYMOUS_TARGETS:
                    self.assertIsNone(await database.scalar(
                        select(1).select_from(target.table),
                    ))
        self.assertNotIn(credential, json.dumps(asdict(evidence)))

    async def test_unconfirmed_pilot_boundary_blocks_purge(self) -> None:
        class _UnconfirmedPilot(_CommerceControls):
            async def verify_pilot_boundary(
                self, _database: AsyncSession,
            ) -> bool:
                return False

        controls = _UnconfirmedPilot(self.secret, self.link_secret)
        with self.assertRaisesRegex(CloseoutError, "pilot boundary"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                feature_targets=_FEATURE_TARGETS,
                non_participant_tables=_CATALOG_TABLES,
            )
        self.assertTrue(controls.isolated)
        self.assertFalse(controls.marker)
        async with self.sessions() as database:
            self.assertIsNotNone(await find_session(database, self.secret))

    async def test_unregistered_store_blocks_closeout(self) -> None:
        controls = self.controls
        with self.assertRaisesRegex(CloseoutError, "primary inventory"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                non_participant_tables=_CATALOG_TABLES,
            )
        self.assertTrue(controls.isolated)
        self.assertIn(ExternalStore.EVALUATION, controls.stores)

    async def test_residual_evaluation_cannot_pass_verification(self) -> None:
        controls = _ResidualEvaluation(self.secret, self.link_secret)
        with self.assertRaisesRegex(CloseoutError, "evaluation retrieval"):
            await run_closeout(
                self.sessions, controls, evaluation_signed_off=True,
                feature_targets=_FEATURE_TARGETS,
                non_participant_tables=_CATALOG_TABLES,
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
                non_participant_tables=_CATALOG_TABLES,
            )

        self.assertTrue(controls.isolated)
        async with self.sessions() as database:
            self.assertEqual(
                await database.scalar(select(mixed_orders.c.order_key)),
                _ORDER,
            )
