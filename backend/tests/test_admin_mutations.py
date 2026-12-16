"""Exercise privileged state changes against actual database transactions."""

from collections.abc import AsyncIterator
from unittest import TestCase

import pytest
import pytest_asyncio
from pydantic import SecretStr
from sqlalchemy import insert, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.models import invite
from api.admin.audit import admin_audit
from api.admin.catalog import (
    ProductCreate,
    ProductPatch,
    create_product,
    patch_product,
    unpublish_product,
)
from api.admin.orders import StatusPatch, change_status, get_order
from api.catalog.models import product
from api.config import Settings
from api.db import Base, build_engine
from api.errors import ApiError
from api.orders.models import order_line, shopper_order

_ACTOR = "synthetic-staff"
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
        await database.execute(insert(invite).values(
            shopper_id="shopper", email="fixture@example.test",
            email_key="fixture@example.test",
        ))
        await database.execute(insert(shopper_order).values(
            id=_ORDER, shopper_id="shopper", status="Placed", currency="USD",
            subtotal_minor=500, discount_minor=25, total_minor=475,
            fictional_details={
                "customer_name": "Example Shopper", "street": "1 Sample St",
                "city": "Sampletown", "postal_code": "00000",
            },
        ))
        await database.execute(insert(order_line).values(
            order_id=_ORDER, product_id=_PRODUCT, name="Snapshot name",
            quantity=1, unit_price_minor=500,
        ))


@pytest.mark.asyncio
async def test_checkout_version_blocks_stale_catalog_writes(sessions) -> None:
    """dea542aea3fa4e83a13d1caf717ad578 TASK-001 AC-001: reject stale writes.

    Both catalog edit and unpublish reject an outdated product version.
    """
    async with sessions.begin() as database:
        created = await create_product(database, _ACTOR, ProductCreate(
            id=_PRODUCT, name="Laptop", type="laptop", currency="USD",
            price_minor=500, stock=2, published=True,
        ))
    async with sessions.begin() as database:
        await database.execute(update(product).where(product.c.id == _PRODUCT)
                               .values(stock=1, version=product.c.version + 1))

    with pytest.raises(ApiError) as stale_patch:
        async with sessions.begin() as database:
            await patch_product(database, _ACTOR, _PRODUCT, ProductPatch(
                expected_version=created.version, stock=10,
            ))
    with pytest.raises(ApiError) as stale_delete:
        async with sessions.begin() as database:
            await unpublish_product(database, _ACTOR, _PRODUCT, created.version)
    _CHECK.assertEqual(stale_patch.value.status_code, 409)
    _CHECK.assertEqual(stale_delete.value.status_code, 409)

    async with sessions.begin() as database:
        current = await patch_product(database, _ACTOR, _PRODUCT, ProductPatch(
            expected_version=created.version + 1, price_minor=600,
        ))
        _CHECK.assertEqual(
            (current.version, current.stock, current.published), (3, 1, True),
        )
        actions = await database.scalars(select(admin_audit.c.action))
        _CHECK.assertEqual(sorted(actions), ["create", "update"])


@pytest.mark.asyncio
async def test_status_correction_and_stale_state_are_atomic(sessions) -> None:
    """dea542aea3fa4e83a13d1caf717ad578 TASK-001 AC-001: pair status and audit.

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
            await change_status(database, _ACTOR, _ORDER, correction)
    async with sessions.begin() as database:
        original = await get_order(database, _ORDER)
        _CHECK.assertEqual(original.status, "Placed")
        _CHECK.assertEqual(original.correction_history, [])
        await database.execute(text("DROP TRIGGER reject_admin_audit"))
        result = await change_status(database, _ACTOR, _ORDER, correction)

    _CHECK.assertEqual(result.status, "Shipped")
    _CHECK.assertEqual(result.lines, original.lines)
    _CHECK.assertEqual(result.final_total_minor, original.final_total_minor)
    (record,) = result.correction_history
    _CHECK.assertEqual(
        (record.actor, record.old_status, record.new_status, record.reason),
        (_ACTOR, "Placed", "Shipped", "Corrected a simulated scan"),
    )

    with pytest.raises(ApiError) as stale:
        async with sessions.begin() as database:
            await change_status(database, _ACTOR, _ORDER, correction)
    _CHECK.assertEqual(stale.value.status_code, 409)
    async with sessions.begin() as database:
        _CHECK.assertEqual(await get_order(database, _ORDER), result)


@pytest.mark.asyncio
async def test_revisited_status_requires_current_version(sessions) -> None:
    """dea542aea3fa4e83a13d1caf717ad578 TASK-001 AC-001: reject recycled state."""
    await _seed_order(sessions)
    advance = StatusPatch(
        expected_status="Placed", target_status="Packed", mode="advance",
        expected_status_version=1,
    )
    async with sessions.begin() as database:
        await change_status(database, _ACTOR, _ORDER, advance)
    async with sessions.begin() as database:
        restored = await change_status(database, _ACTOR, _ORDER, StatusPatch(
            expected_status="Packed", target_status="Placed", mode="correction",
            reason="Reversed a premature update",
        ))
    _CHECK.assertEqual(restored.status_version, 3)
    for version in (1, None):
        with pytest.raises(ApiError) as conflict:
            async with sessions.begin() as database:
                await change_status(database, _ACTOR, _ORDER, advance.model_copy(
                    update={"expected_status_version": version},
                ))
        _CHECK.assertEqual(conflict.value.status_code, 409)
