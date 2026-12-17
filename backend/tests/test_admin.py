"""Exercise public retailer and storefront transactions through HTTP."""

from collections.abc import AsyncIterator
from io import BytesIO
from pathlib import Path
from unittest import TestCase
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from pydantic import SecretStr
from sqlalchemy import select, text

from api.admin.audit import admin_audit
from api.cart.credential import create_cart
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.media.service import LocalMediaStorage, UploadPolicy
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    anonymous_order_submission,
)

_API = "/api/v1"
_ADMIN = f"{_API}/admin"
_PRODUCT = f"{_ADMIN}/products/accessory"
_STOREFRONT = f"{_API}/products/accessory"
_ORDERS = f"{_API}/orders"
_ORIGIN = "https://testserver"
_VERSION_HEADER = "X-Order-Status-Version"
_REASON = "Corrected a simulated scan"
_CHECK = TestCase()


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Provide separate transaction connections and private test media."""
    path = tmp_path / "admin.db"
    application = create_app(
        Settings(
            database_mode="local",
            database_url=SecretStr(f"sqlite+aiosqlite:///{path}"),
        ),
        media_storage=LocalMediaStorage(tmp_path / "media"),
    )
    application.state.media_upload_policy = UploadPolicy(
        formats={"PNG"}, max_bytes=4096, max_pixels=100,
    )
    async with application.router.lifespan_context(application):
        async with application.state.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
        yield application


@pytest_asyncio.fixture
async def clients(
    app: FastAPI,
) -> AsyncIterator[tuple[AsyncClient, AsyncClient]]:
    """Make fresh requests with neither identity overrides nor cookies."""
    transport = ASGITransport(app=app)
    async with (
        AsyncClient(transport=transport, base_url=_ORIGIN) as admin,
        AsyncClient(transport=transport, base_url=_ORIGIN) as shopper,
    ):
        yield admin, shopper


async def _create(admin: AsyncClient, kind: str = "accessory") -> dict:
    response = await admin.post(f"{_ADMIN}/products", json={
        "id": kind, "type": kind, "name": f"Original {kind}",
        "price_minor": 2500, "currency": "USD", "stock": 4,
        "published": True,
    }, headers={"Origin": _ORIGIN, "Sec-Fetch-Site": "same-origin"})
    _CHECK.assertEqual(response.status_code, 201, response.text)
    return response.json()


async def _seed_order(app: FastAPI, quantity: int) -> str:
    order_id = uuid4().hex
    total = 2500 * quantity
    async with app.state.session_factory.begin() as database:
        cart_id, _ = await create_cart(database)
        await database.execute(anonymous_order.insert().values(
            id=order_id, cart_id=cart_id, tracking_verifier="a" * 64,
            status="Placed", currency="USD", subtotal_minor=total,
            discount_minor=0, total_minor=total, fictional_details={
                "customer_name": "Avery Example",
                "street": "42 Fictional Lane",
                "city": "Sample City", "postal_code": "00000",
            },
        ))
        await database.execute(anonymous_order_line.insert().values(
            order_id=order_id, product_id="accessory", quantity=quantity,
            name="Original accessory", unit_price_minor=2500,
        ))
        await database.execute(anonymous_order_submission.insert().values(
            cart_id=cart_id, order_id=order_id, key_hash="b" * 64,
            request_hash="c" * 64, confirmation_ciphertext=b"private replay",
        ))
    return order_id


async def _get(client: AsyncClient, path: str, **kwargs) -> dict | list:
    return (await client.get(path, **kwargs)).raise_for_status().json()


async def _upload(admin, version, color, alt, **params) -> dict:
    metadata = PngInfo()
    metadata.add_text("fixture", "not part of the sanitized image")
    with BytesIO() as output, Image.new("RGB", (2, 2), color) as image:
        image.save(output, format="PNG", pnginfo=metadata)
        response = await admin.post(f"{_PRODUCT}/images", params={
            "expected_version": version, "alt": alt, **params,
        }, content=output.getvalue())
    _CHECK.assertEqual(response.status_code, 201, response.text)
    return response.json()


async def _events(app: FastAPI, resource_type: str) -> list:
    async with app.state.session_factory() as database:
        rows = await database.execute(select(admin_audit).where(
            admin_audit.c.resource_type == resource_type,
        ).order_by(admin_audit.c.occurred_at, admin_audit.c.id))
        return list(rows.mappings())


@pytest.mark.asyncio
async def test_storefront_edits_and_unpublish_preserve_receipt(
    app, clients,
):
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Verify fresh catalog edits, image preview, and stable order snapshots.
    """
    admin, shopper = clients
    for kind in ("laptop", "accessory"):
        await _create(admin, kind)
        catalog = await _get(
            shopper, f"{_API}/products", params={"type": kind},
        )
        _CHECK.assertEqual([item["id"] for item in catalog["items"]], [kind])

    order_id = await _seed_order(app, 2)
    order_path = f"{_ADMIN}/orders/{order_id}"
    receipt = await _get(admin, order_path)
    _CHECK.assertEqual(receipt["final_total_minor"], 5000)
    _CHECK.assertEqual(receipt["lines"], [{
        "product_id": "accessory", "name": "Original accessory",
        "quantity": 2,
    }])

    before = await _get(shopper, _STOREFRONT)
    changes = {"name": "Updated sleeve", "price_minor": 4200, "stock": 7}
    edited = await admin.patch(_PRODUCT, json={
        **changes, "expected_version": before["version"],
        "specs": {"max_screen_inches": 15.6},
    })
    first = await _upload(
        admin, edited.raise_for_status().json()["version"], "red", "Old photo",
    )
    old_image = first["images"][0]["id"]
    updated = await _upload(
        admin, first["version"], "blue", "Updated sleeve photo",
        replace_image_id=old_image,
    )

    storefront = await _get(shopper, _STOREFRONT)
    _CHECK.assertEqual(
        {field: storefront[field] for field in changes}, changes,
    )
    _CHECK.assertEqual(storefront["specs"]["max_screen_inches"], 15.6)
    image, = storefront["images"]
    _CHECK.assertNotEqual(image["id"], old_image)
    _CHECK.assertEqual(image["alt"], "Updated sleeve photo")
    protected = (await shopper.get(image["url"])).raise_for_status()
    _CHECK.assertEqual(protected.headers["content-type"], "image/png")
    with Image.open(BytesIO(protected.content)) as pixels:
        _CHECK.assertNotIn("fixture", pixels.info)
        _CHECK.assertEqual(pixels.convert("RGB").getpixel((0, 0)), (0, 0, 255))
    _CHECK.assertEqual(await _get(admin, order_path), receipt)

    removed = await admin.request("DELETE", _PRODUCT, json={
        "expected_version": updated["version"],
    })
    unpublished = removed.raise_for_status().json()
    _CHECK.assertFalse(unpublished["published"])
    preview, = unpublished["images"]
    _CHECK.assertEqual(preview["url"], f"{_PRODUCT}/images/{image['id']}")
    preview_bytes = (await shopper.get(preview["url"])).raise_for_status()
    _CHECK.assertEqual(preview_bytes.content, protected.content)
    wrong_listing = f"{_ADMIN}/products/laptop/images/{image['id']}"
    _CHECK.assertEqual((await shopper.get(wrong_listing)).status_code, 404)
    for event in await _events(app, "product"):
        _CHECK.assertEqual(event["operation_kind"], "anonymous")
        _CHECK.assertIsNone(event["actor"])
    for hidden in (_STOREFRONT, image["url"]):
        _CHECK.assertEqual((await shopper.get(hidden)).status_code, 404)
    accessories = await _get(
        shopper, f"{_API}/products", params={"type": "accessory"},
    )
    _CHECK.assertEqual(accessories["items"], [])
    _CHECK.assertEqual(await _get(admin, order_path), receipt)
    for retired in (_ORDERS, f"{_ORDERS}/{order_id}"):
        _CHECK.assertEqual((await shopper.get(retired)).status_code, 404)


@pytest.mark.asyncio
async def test_rejected_catalog_writes_change_nothing(app, clients):
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Verify invalid catalog values and cross-origin writes change nothing.
    """
    admin, shopper = clients
    created = await _create(admin)
    original = await _get(shopper, _STOREFRONT)
    version = {"expected_version": created["version"]}
    for field in ("stock", "price_minor"):
        invalid = await admin.patch(_PRODUCT, json={
            **version, "name": "Must not be applied", field: -1,
        })
        _CHECK.assertEqual(invalid.status_code, 422, invalid.text)
        _CHECK.assertEqual(invalid.json()["fields"], {field: "out_of_range"})
    bad_image = await admin.post(f"{_PRODUCT}/images", params={
        **version, "alt": "Not an image",
    }, content=b"not a raster", headers={"Content-Type": "image/png"})
    _CHECK.assertEqual(bad_image.status_code, 422, bad_image.text)
    _CHECK.assertEqual(bad_image.json()["code"], "invalid_image")
    with BytesIO() as output, Image.new("RGB", (11, 10)) as large_image:
        large_image.save(output, format="PNG")
        too_many_pixels = output.getvalue()
    for content in (b"x" * 4097, too_many_pixels):
        oversized = await admin.post(f"{_PRODUCT}/images", params={
            **version, "alt": "Exceeds the limit",
        }, content=content)
        _CHECK.assertEqual(oversized.status_code, 413)
        _CHECK.assertEqual(oversized.json()["code"], "image_too_large")
    for headers in (
        {"Origin": "https://unrelated.test"},
        {"Origin": _ORIGIN, "Sec-Fetch-Site": "same-site"},
        {"Sec-Fetch-Site": "same-origin"},
    ):
        denied = await shopper.patch(
            _PRODUCT, json={**version, "stock": 0}, headers=headers,
        )
        _CHECK.assertEqual(denied.status_code, 403)
        _CHECK.assertEqual(denied.json()["code"], "invalid_origin")
    _CHECK.assertEqual(await _get(admin, f"{_ADMIN}/products"), [created])
    _CHECK.assertEqual(await _get(shopper, _STOREFRONT), original)
    _CHECK.assertEqual(
        [event["action"] for event in await _events(app, "product")],
        ["create"],
    )


@pytest.mark.asyncio
async def test_status_transitions_and_audit_propagate_atomically(
    app, clients,
):
    """49286185e128497bb5a3686c1a638338 TASK-001 AC-001.

    Verify exact order projections, safe rejections, and atomic audit writes.
    """
    admin, shopper = clients
    await _create(admin)
    order_id = await _seed_order(app, 1)
    detail = f"{_ADMIN}/orders/{order_id}"
    status_path = f"{detail}/status"
    initial_response = (await shopper.get(detail)).raise_for_status()
    initial = {
        "id": order_id, "status": "Placed", "currency": "USD",
        "final_total_minor": 2500, "lines": [{
            "product_id": "accessory", "name": "Original accessory",
            "quantity": 1,
        }],
    }
    _CHECK.assertEqual(initial_response.json(), initial)
    _CHECK.assertEqual(initial_response.headers[_VERSION_HEADER], "1")
    _CHECK.assertEqual(await _get(shopper, f"{_ADMIN}/orders"), [initial])
    initial_version = int(initial_response.headers[_VERSION_HEADER])
    advance = {
        "mode": "advance", "expected_status": "Placed",
        "expected_status_version": initial_version,
        "target_status": "Packed",
    }
    skipped = await admin.patch(status_path, json={
        **advance, "target_status": "Shipped",
    })
    _CHECK.assertEqual(skipped.status_code, 422)
    _CHECK.assertEqual(skipped.json()["code"], "invalid_status_transition")
    missing = await admin.patch(status_path, json={
        **advance, "mode": "correction",
    })
    _CHECK.assertEqual(missing.status_code, 422)
    private_reason = "Private address must not be echoed"
    invalid = await admin.patch(status_path, json={
        **advance, "mode": "correction", "reason": private_reason,
        "fictional_details": private_reason,
    })
    _CHECK.assertEqual(invalid.status_code, 422)
    _CHECK.assertNotIn(private_reason, invalid.text)
    _CHECK.assertNotIn("fictional_details", invalid.text)
    denied = await shopper.patch(status_path, json=advance, headers={
        "Origin": "null", "Sec-Fetch-Site": "cross-site",
    })
    _CHECK.assertEqual(denied.status_code, 403)
    _CHECK.assertEqual(await _get(admin, detail), initial)
    _CHECK.assertEqual(await _events(app, "order"), [])

    async with app.state.session_factory.begin() as database:
        await database.execute(text(
            "CREATE TRIGGER reject_order_audit BEFORE INSERT ON admin_audit "
            "WHEN NEW.resource_type = 'order' BEGIN "
            "SELECT RAISE(ABORT, 'audit unavailable'); END"
        ))
    failed = await admin.patch(status_path, json=advance)
    _CHECK.assertEqual(failed.status_code, 500)
    _CHECK.assertEqual(await _get(admin, detail), initial)
    _CHECK.assertEqual(await _events(app, "order"), [])
    async with app.state.session_factory.begin() as database:
        await database.execute(text("DROP TRIGGER reject_order_audit"))

    packed = await admin.patch(status_path, json=advance)
    current = packed.raise_for_status().json()
    _CHECK.assertEqual(current, {**initial, "status": "Packed"})
    stale = await admin.patch(status_path, json=advance)
    _CHECK.assertEqual(stale.status_code, 409)
    _CHECK.assertEqual(stale.json()["code"], "stale_order_status")
    _CHECK.assertEqual(await _get(admin, detail), current)
    _CHECK.assertEqual(len(await _events(app, "order")), 1)
    shipped = await admin.patch(status_path, json={
        **advance, "expected_status": "Packed", "target_status": "Shipped",
        "expected_status_version": int(packed.headers[_VERSION_HEADER]),
    })
    current = shipped.raise_for_status().json()
    _CHECK.assertEqual(current, {**initial, "status": "Shipped"})
    delivery = {
        **advance, "expected_status": "Shipped", "target_status": "Delivered",
        "expected_status_version": int(shipped.headers[_VERSION_HEADER]),
    }
    delivered = await admin.patch(status_path, json=delivery)
    current = delivered.raise_for_status().json()
    _CHECK.assertEqual(current, {**initial, "status": "Delivered"})

    terminal = {
        "expected_status": "Delivered", "target_status": "Shipped",
        "expected_status_version": int(delivered.headers[_VERSION_HEADER]),
    }
    blocked = await admin.patch(status_path, json={
        **terminal, "mode": "advance",
    })
    _CHECK.assertEqual(blocked.status_code, 422)
    _CHECK.assertEqual(await _get(admin, detail), current)
    corrected = await admin.patch(status_path, json={
        **terminal, "mode": "correction", "reason": _REASON,
    })
    saved = corrected.raise_for_status().json()
    _CHECK.assertEqual(saved, {**initial, "status": "Shipped"})
    _CHECK.assertEqual(corrected.headers[_VERSION_HEADER], "5")
    events = await _events(app, "order")
    _CHECK.assertEqual(
        [(event["action"], event["before_data"]["status"],
          event["after_data"]["status"]) for event in events],
        [("advance", "Placed", "Packed"), ("advance", "Packed", "Shipped"),
         ("advance", "Shipped", "Delivered"),
         ("correction", "Delivered", "Shipped")],
    )
    _CHECK.assertEqual(events[-1]["reason"], _REASON)
    for event in events:
        _CHECK.assertIsNone(event["actor"])
        _CHECK.assertEqual(event["operation_kind"], "anonymous")
    reopened = await _get(admin, detail)
    _CHECK.assertEqual(reopened["status"], "Shipped")
    _CHECK.assertEqual(await _get(shopper, f"{_ADMIN}/orders"), [saved])
    stale_version = await admin.patch(status_path, json=delivery)
    _CHECK.assertEqual(stale_version.status_code, 409, stale_version.text)
    _CHECK.assertEqual(stale_version.json()["code"], "stale_order_status")
    _CHECK.assertEqual(await _get(admin, detail), reopened)
    _CHECK.assertEqual(reopened, saved)
    _CHECK.assertEqual(await _events(app, "order"), events)
