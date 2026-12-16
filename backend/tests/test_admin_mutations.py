"""Exercise public state changes against actual database transactions."""

from collections.abc import AsyncIterator
from unittest import TestCase

import pytest
import pytest_asyncio
from pydantic import SecretStr
from sqlalchemy import insert, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.admin.audit import admin_audit, append_event
from api.admin.catalog import (
    ProductCreate,
    ProductPatch,
    create_product,
    patch_product,
    unpublish_product,
)
from api.admin.orders import StatusPatch, change_status, get_order
from api.cart.credential import create_cart
from api.catalog.models import product
from api.config import Settings
from api.db import Base, build_engine
from api.errors import ApiError
from api.orders.models import anonymous_order, anonymous_order_line

_ORDER = "synthetic-order"
_PRODUCT = "synthetic-product"
_CHECK = TestCase()


@pytest_asyncio.fixture
async def sessions() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Provide portable schema and a unit of work without outside services."""
    engine = build_engine(Settings(
        database_mode="local",
        database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
    ))
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        yield async_sessionmaker(engine)
    finally:
        await engine.dispose()


async def _seed_order(sessions: async_sessionmaker[AsyncSession]) -> None:
    async with sessions.begin() as database:
        cart_id, _ = await create_cart(database)
        await database.execute(insert(anonymous_order).values(
            id=_ORDER, cart_id=cart_id, tracking_verifier="a" * 64,
            status="Placed", currency="USD",
            subtotal_minor=500, discount_minor=25, total_minor=475,
            fictional_details={
                "customer_name": "Example Shopper", "street": "1 Sample St",
                "city": "Sampletown", "postal_code": "00000",
            },
        ))
        await database.execute(insert(anonymous_order_line).values(
            order_id=_ORDER, product_id=_PRODUCT, name="Snapshot name",
            quantity=1, unit_price_minor=500,
        ))


@pytest.mark.asyncio
async def test_checkout_version_blocks_stale_catalog_writes(sessions) -> None:
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Both catalog edit and unpublish reject an outdated product version.
    """
    async with sessions.begin() as database:
        created = await create_product(database, ProductCreate(
            id=_PRODUCT, name="Laptop", type="laptop", currency="USD",
            price_minor=500, stock=2, published=True,
        ))
    async with sessions.begin() as database:
        await database.execute(update(product).where(product.c.id == _PRODUCT)
                               .values(stock=1, version=product.c.version + 1))

    with pytest.raises(ApiError) as stale_patch:
        async with sessions.begin() as database:
            await patch_product(database, _PRODUCT, ProductPatch(
                expected_version=created.version, stock=10,
            ))
    with pytest.raises(ApiError) as stale_delete:
        async with sessions.begin() as database:
            await unpublish_product(database, _PRODUCT, created.version)
    _CHECK.assertEqual(stale_patch.value.status_code, 409)
    _CHECK.assertEqual(stale_delete.value.status_code, 409)

    async with sessions.begin() as database:
        current = await patch_product(database, _PRODUCT, ProductPatch(
            expected_version=created.version + 1, price_minor=600,
        ))
        _CHECK.assertEqual(
            (current.version, current.stock, current.published), (3, 1, True),
        )
        actions = await database.scalars(select(admin_audit.c.action))
        _CHECK.assertEqual(sorted(actions), ["create", "update"])


@pytest.mark.asyncio
async def test_status_correction_and_stale_state_are_atomic(sessions) -> None:
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Failed audit inserts roll back status; stale edits leave both unchanged.
    """
    await _seed_order(sessions)
    correction = StatusPatch(
        expected_status="Placed", target_status="Shipped", mode="correction",
        reason="  Corrected a simulated scan  ",
    )
    async with sessions.begin() as database:
        await database.execute(text(
            "CREATE TRIGGER reject_admin_audit BEFORE INSERT ON admin_audit "
            "BEGIN SELECT RAISE(ABORT, 'fixture'); END"
        ))

    with pytest.raises(IntegrityError):
        async with sessions.begin() as database:
            await change_status(database, _ORDER, correction)
    async with sessions.begin() as database:
        original, version = await get_order(database, _ORDER)
        _CHECK.assertEqual(original.status, "Placed")
        _CHECK.assertEqual(version, 1)
        await database.execute(text("DROP TRIGGER reject_admin_audit"))
        result, version = await change_status(database, _ORDER, correction)

    _CHECK.assertEqual(result.status, "Shipped")
    _CHECK.assertEqual(result.lines, original.lines)
    _CHECK.assertEqual(result.final_total_minor, original.final_total_minor)
    _CHECK.assertEqual(version, 2)

    with pytest.raises(ApiError) as stale:
        async with sessions.begin() as database:
            await change_status(database, _ORDER, correction)
    _CHECK.assertEqual(stale.value.status_code, 409)
    async with sessions.begin() as database:
        saved = await get_order(database, _ORDER)
        _CHECK.assertEqual(saved, (result, version))
        audit = (await database.execute(select(admin_audit))).mappings().one()
        _CHECK.assertEqual(audit["before_data"], {"status": "Placed"})
        _CHECK.assertEqual(audit["after_data"], {"status": "Shipped"})
        _CHECK.assertEqual(audit["reason"], "Corrected a simulated scan")
        _CHECK.assertEqual(audit["operation_kind"], "anonymous")
        _CHECK.assertIsNone(audit["actor"])


@pytest.mark.asyncio
async def test_revisited_status_requires_current_version(sessions) -> None:
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Verify a recycled status rejects stale or missing revisions.
    """
    await _seed_order(sessions)
    advance = StatusPatch(
        expected_status="Placed", target_status="Packed", mode="advance",
        expected_status_version=1,
    )
    async with sessions.begin() as database:
        await change_status(database, _ORDER, advance)
    async with sessions.begin() as database:
        correction = StatusPatch(
            expected_status="Packed", target_status="Placed", mode="correction",
            reason="Reversed a premature update",
        )
        restored, version = await change_status(database, _ORDER, correction)
    _CHECK.assertEqual(restored.status, "Placed")
    _CHECK.assertEqual(version, 3)
    for version in (1, None):
        with pytest.raises(ApiError) as conflict:
            async with sessions.begin() as database:
                await change_status(database, _ORDER, advance.model_copy(
                    update={"expected_status_version": version},
                ))
        _CHECK.assertEqual(conflict.value.status_code, 409)


@pytest.mark.asyncio
async def test_audit_supports_offline_attribution(sessions) -> None:
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Verify offline attribution is distinct from anonymous public actions.
    """
    async with sessions.begin() as database:
        await append_event(
            database, actor="operations-reference", resource_type="product",
            resource_id=_PRODUCT, action="update", before={"stock": 1},
            after={"stock": 2},
        )
        audit = (await database.execute(select(admin_audit))).mappings().one()
    _CHECK.assertEqual(audit["operation_kind"], "offline")
    _CHECK.assertEqual(audit["actor"], "operations-reference")
