"""Exercise public state changes against actual database transactions."""

from collections.abc import AsyncIterator
from io import BytesIO
from pathlib import Path
from unittest import TestCase
from urllib.parse import urlsplit

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from PIL import Image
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
from api.catalog.models import image, product
from api.catalog.service import lock_products
from api.config import Settings
from api.db import Base, build_engine
from api.errors import ApiError
from api.main import create_app
from api.media.service import LocalMediaStorage, UploadPolicy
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


@pytest_asyncio.fixture
async def recovery_app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Use an isolated local database and retained synthetic image bytes."""
    app = create_app(Settings(
        database_mode="local",
        database_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'pilot.db'}"),
    ), media_storage=LocalMediaStorage(tmp_path / "media"))
    app.state.media_upload_policy = UploadPolicy(
        formats={"PNG"}, max_bytes=4096, max_pixels=100,
    )
    async with app.router.lifespan_context(app):
        async with app.state.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
        yield app


async def _upload_recovery_image(client, path, version, color, **options):
    output = BytesIO()
    with Image.new("RGB", (2, 2), color=color) as raster:
        raster.save(output, format="PNG")
    response = await client.post(
        f"{path}/images", content=output.getvalue(),
        params={"expected_version": version, "alt": color, **options},
        headers={"Content-Type": "image/png"},
    )
    _CHECK.assertEqual(response.status_code, 201)
    return response.json()


async def _place_recovery_order(shopper):
    (await shopper.post("/api/v1/cart/bootstrap")).raise_for_status()
    (await shopper.put(
        f"/api/v1/cart/items/{_PRODUCT}", json={"quantity": 2},
    )).raise_for_status()
    quote = (await shopper.post("/api/v1/checkout/quote")).raise_for_status()
    placed = await shopper.post("/api/v1/checkout/orders", json={
        "quote_reference": quote.json()["quote_reference"],
        "fictional_details": {
            "customer_name": "Example Shopper", "street": "1 Sample St",
            "city": "Sampletown", "postal_code": "00000",
        },
        "simulated_outcome": "success",
    }, headers={"Idempotency-Key": "rehearsal-checkout"})
    _CHECK.assertEqual(placed.status_code, 201)
    return placed.json()


async def _rehearse_offline_correction(
    database, order_id, original_image, expected_version,
):
    """Apply the fixture's restricted corrections, not a public API call."""
    await lock_products(database, [_PRODUCT])
    listing_filter = product.c.id == _PRODUCT
    current = (await database.execute(select(product).where(
        listing_filter,
    ))).mappings().one()
    _CHECK.assertEqual(current["version"], expected_version)
    edits = (await database.execute(select(admin_audit).where(
        admin_audit.c.resource_id == _PRODUCT,
    ))).mappings().all()
    by_version = {event["after_data"]["version"]: event for event in edits}
    disruption = by_version[expected_version - 3]
    replacement = by_version[expected_version - 2]
    restock = by_version[expected_version]
    _CHECK.assertEqual(disruption["operation_kind"], "anonymous")
    _CHECK.assertEqual(
        current["price_minor"], disruption["after_data"]["price_minor"],
    )
    _CHECK.assertEqual(
        replacement["before_data"]["image_ids"], [original_image["id"]],
    )
    current_image = (await database.scalars(select(image.c.id).where(
        image.c.product_id == _PRODUCT,
    ))).one()
    for later_event in (replacement, restock):
        _CHECK.assertEqual(
            later_event["after_data"]["image_ids"], [current_image],
        )
        _CHECK.assertEqual(
            later_event["after_data"]["price_minor"], current["price_minor"],
        )
    purchased = (await database.scalars(select(
        anonymous_order_line.c.quantity,
    ).where(anonymous_order_line.c.product_id == _PRODUCT))).one()
    adjustment = (
        restock["after_data"]["stock"] - restock["before_data"]["stock"]
    )
    _CHECK.assertEqual(adjustment, 3)
    before = disruption["before_data"]
    reconciled = before["stock"] - purchased + adjustment
    delta = before["stock"] - disruption["after_data"]["stock"]
    _CHECK.assertEqual(current["stock"] + delta, reconciled)
    corrected_version = await database.scalar(update(product).where(
        listing_filter, product.c.version == expected_version,
    ).values(
        price_minor=before["price_minor"], stock=product.c.stock + delta,
        version=product.c.version + 1,
    ).returning(product.c.version))
    _CHECK.assertEqual(corrected_version, expected_version + 1)
    await database.execute(update(image).where(
        image.c.product_id == _PRODUCT, image.c.id == current_image,
    ).values(dict(original_image)))
    await append_event(
        database, actor="synthetic-operations", resource_type="product",
        resource_id=_PRODUCT, action="correction",
        before={
            "stock": current["stock"], "price_minor": current["price_minor"],
            "image_ids": [current_image], "version": expected_version,
        },
        after={
            "stock": reconciled, "price_minor": before["price_minor"],
            "image_ids": [original_image["id"]],
            "version": corrected_version,
        },
        reason="Reconciled the rehearsal listing",
    )

    order_filter = anonymous_order.c.id == order_id
    await database.execute(select(anonymous_order.c.id).where(
        order_filter,
    ).with_for_update())
    order, revision = await get_order(database, order_id)
    _CHECK.assertEqual((order.status, revision), ("Packed", 2))
    event = (await database.execute(select(admin_audit).where(
        admin_audit.c.resource_type == "order",
        admin_audit.c.resource_id == order_id,
    ))).mappings().one()
    _CHECK.assertEqual(event["operation_kind"], "anonymous")
    _CHECK.assertEqual(event["after_data"], {"status": order.status})
    await database.execute(update(anonymous_order).where(order_filter).values(
        status=event["before_data"]["status"],
    ))
    await append_event(
        database, actor="synthetic-operations", resource_type="order",
        resource_id=order_id, action="correction",
        before=event["after_data"], after=event["before_data"],
        reason="Reversed a premature update",
    )


@pytest.mark.asyncio
async def test_selective_recovery_preserves_committed_checkout(
    recovery_app: FastAPI,
) -> None:
    """49286185e128497bb5a3686c1a638338 TASK-003 AC-003.

    Reconcile stock and audit recovery without losing the receipt or link.
    """
    app = recovery_app
    origin = "https://testserver"
    catalog = "/api/v1/admin/products"
    listing_path = f"{catalog}/{_PRODUCT}"
    transport = ASGITransport(app=app)
    async with (
        AsyncClient(transport=transport, base_url=origin,
                    headers={"Origin": origin}) as retailer,
        AsyncClient(transport=transport, base_url=origin,
                    headers={"Origin": origin}) as shopper,
    ):
        created = (await retailer.post(catalog, json={
            "id": _PRODUCT, "type": "accessory", "name": "Reviewed mouse",
            "currency": "USD", "price_minor": 2500, "stock": 10,
            "published": True,
        })).raise_for_status().json()
        baseline = await _upload_recovery_image(
            retailer, listing_path, created["version"], "blue",
        )
        async with app.state.session_factory() as database:
            original_image = (
                await database.execute(select(image))
            ).mappings().one()
        image_url = (
            f"/api/v1/products/{_PRODUCT}/images/{original_image['id']}"
        )
        original_bytes = (
            await shopper.get(image_url)
        ).raise_for_status().content
        disrupted = (await retailer.patch(listing_path, json={
            "expected_version": baseline["version"],
            "price_minor": 3000, "stock": 20,
        })).raise_for_status().json()
        replaced = await _upload_recovery_image(
            retailer, listing_path, disrupted["version"], "red",
            replace_image_id=original_image["id"],
        )
        _CHECK.assertEqual((await shopper.get(image_url)).status_code, 404)

        confirmation = await _place_recovery_order(shopper)
        order_id = confirmation["order_id"]
        link = urlsplit(confirmation["tracking_link"])
        tracking = f"/api/v1{link.path}/tracking"
        _CHECK.assertTrue(link.fragment.startswith("credential="))
        private = {"X-Tracking-Credential": link.fragment.split("=", 1)[1]}
        original = (await shopper.get(
            tracking, headers=private,
        )).raise_for_status().json()
        _CHECK.assertEqual(original["status"], "Placed")
        _CHECK.assertEqual(original["lines"][0]["quantity"], 2)
        _CHECK.assertEqual(original["lines"][0]["unit_price_minor"], 3000)
        advanced = await retailer.patch(
            f"/api/v1/admin/orders/{order_id}/status",
            json={
                "mode": "advance", "expected_status": "Placed",
                "expected_status_version": 1, "target_status": "Packed",
            },
        )
        _CHECK.assertEqual(
            advanced.raise_for_status().json()["status"], "Packed",
        )
        stale = await retailer.patch(listing_path, json={
            "expected_version": replaced["version"], "stock": 10,
        })
        _CHECK.assertEqual(stale.status_code, 409)
        adjusted = (await retailer.patch(listing_path, json={
            "expected_version": replaced["version"] + 1,
            "stock": 21, "name": "Reviewed updated mouse",
        })).raise_for_status().json()
        async with app.state.session_factory.begin() as database:
            await _rehearse_offline_correction(
                database, order_id, original_image, adjusted["version"],
            )

        listing = (await shopper.get(
            f"/api/v1/products/{_PRODUCT}",
        )).raise_for_status().json()
        _CHECK.assertEqual(listing["stock"], 11)
        _CHECK.assertEqual(listing["price_minor"], 2500)
        _CHECK.assertEqual(listing["name"], "Reviewed updated mouse")
        _CHECK.assertEqual(listing["images"], [
            {**baseline["images"][0], "url": image_url},
        ])
        restored = (await shopper.get(image_url)).raise_for_status()
        _CHECK.assertEqual(restored.content, original_bytes)
        tracked = await shopper.get(tracking, headers=private)
        _CHECK.assertEqual(tracked.raise_for_status().json(), original)
        _CHECK.assertEqual((await shopper.get(tracking)).status_code, 404)

    async with app.state.session_factory() as database:
        committed = (
            await database.scalars(select(anonymous_order.c.id))
        ).one()
        _CHECK.assertEqual(committed, order_id)
        events = (await database.execute(select(admin_audit).where(
            admin_audit.c.action == "correction",
        ))).mappings().all()
        _CHECK.assertEqual(len(events), 2)
        _CHECK.assertEqual(
            {event["operation_kind"] for event in events}, {"offline"},
        )
        _CHECK.assertEqual(
            {event["resource_id"]: event["reason"] for event in events},
            {
                _PRODUCT: "Reconciled the rehearsal listing",
                order_id: "Reversed a premature update",
            },
        )
