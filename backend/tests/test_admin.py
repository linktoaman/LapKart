"""Exercise shared admin and shopper transactions through the HTTP API."""

from collections.abc import AsyncIterator
from io import BytesIO
from pathlib import Path
from unittest import TestCase

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient, Response
from PIL import Image
from pydantic import SecretStr
from sqlalchemy import select, text

from api.access.guards import SESSION_COOKIE
from api.access.providers import AccessProviders, StaffEntitlement
from api.access.service import (
    Identity,
    create_session,
    csrf_token,
    provision_invite,
)
from api.admin.audit import admin_audit
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.media.service import LocalMediaStorage, UploadPolicy

_API = "/api/v1"
_ADMIN = f"{_API}/admin"
_PRODUCT = f"{_ADMIN}/products/accessory"
_STOREFRONT = f"{_API}/products/accessory"
_ORDERS = f"{_API}/orders"
_SUBJECT = "synthetic-staff"
_REASON = "Corrected a simulated scan"
_CHECK = TestCase()


class _StaffAuthority:
    async def admin_entitlement(self, subject: str) -> StaffEntitlement | None:
        return StaffEntitlement("fixture") if subject == _SUBJECT else None


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Provide separate transaction connections and private test media."""
    path = tmp_path / "admin.db"
    application = create_app(
        Settings(
            database_mode="local",
            database_url=SecretStr(f"sqlite+aiosqlite:///{path}"),
        ),
        access_providers=AccessProviders(staff_federation=_StaffAuthority()),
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


def _client(app: FastAPI, secret: str) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="https://testserver",
        cookies={SESSION_COOKIE: secret},
        headers={"X-CSRF-Token": csrf_token(secret)},
    )


@pytest_asyncio.fixture
async def clients(
    app: FastAPI,
) -> AsyncIterator[tuple[AsyncClient, AsyncClient]]:
    """Authenticate both roles with real cookies and valid CSRF tokens."""
    async with app.state.session_factory.begin() as database:
        owner = await provision_invite(database, "shopper@example.test")
        staff = await create_session(database, Identity(
            role="admin", staff_subject=_SUBJECT, staff_version="fixture",
        ), old_secret=None, ttl=600)
        buyer = await create_session(database, Identity(
            role="shopper", shopper_id=owner,
        ), old_secret=None, ttl=600)
    async with _client(app, staff) as admin, _client(app, buyer) as shopper:
        yield admin, shopper


async def _create(admin: AsyncClient, kind: str = "accessory") -> dict:
    response = await admin.post(f"{_ADMIN}/products", json={
        "id": kind, "type": kind, "name": f"Original {kind}",
        "price_minor": 2500, "currency": "USD", "stock": 4,
        "published": True,
    })
    _CHECK.assertEqual(response.status_code, 201, response.text)
    return response.json()


async def _quote(shopper: AsyncClient, quantity: int) -> dict:
    cart = await shopper.put(
        f"{_API}/cart/items/accessory", json={"quantity": quantity},
    )
    cart.raise_for_status()
    quote = await shopper.post(f"{_API}/checkout/quote", json={})
    return {
        "quote_reference": quote.raise_for_status().json()["quote_reference"],
        "fictional_details": {
            "customer_name": "Avery Example", "street": "42 Fictional Lane",
            "city": "Sample City", "postal_code": "00000",
        },
        "simulated_outcome": "success",
    }


async def _place(shopper: AsyncClient, payload: dict) -> Response:
    return await shopper.post(
        f"{_API}/checkout/orders", json=payload,
        headers={"Idempotency-Key": "admin-regression-checkout"},
    )


async def _get(client: AsyncClient, path: str, **kwargs) -> dict | list:
    return (await client.get(path, **kwargs)).raise_for_status().json()


async def _upload(admin, version, color, alt, **params) -> dict:
    with BytesIO() as output, Image.new("RGB", (2, 2), color) as image:
        image.save(output, format="PNG")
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
async def test_storefront_edits_and_unpublish_preserve_receipt(clients):
    """FEAT-006/TASK-003/AC-003: propagate edits but keep order totals."""
    admin, shopper = clients
    for kind in ("laptop", "accessory"):
        await _create(admin, kind)
        catalog = await _get(
            shopper, f"{_API}/products", params={"type": kind},
        )
        _CHECK.assertEqual([item["id"] for item in catalog["items"]], [kind])

    placed = await _place(shopper, await _quote(shopper, 2))
    _CHECK.assertEqual(placed.status_code, 201, placed.text)
    order_id = placed.json()["order_id"]
    order_path = f"{_ORDERS}/{order_id}"
    receipt = await _get(shopper, order_path)
    _CHECK.assertEqual(receipt["final_total_minor"], 5000)
    _CHECK.assertEqual(receipt["lines"], [{
        "product_id": "accessory", "name": "Original accessory",
        "unit_price_minor": 2500, "quantity": 2,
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
        _CHECK.assertEqual(pixels.convert("RGB").getpixel((0, 0)), (0, 0, 255))
    _CHECK.assertEqual(await _get(shopper, order_path), receipt)

    removed = await admin.request("DELETE", _PRODUCT, json={
        "expected_version": updated["version"],
    })
    _CHECK.assertFalse(removed.raise_for_status().json()["published"])
    for hidden in (_STOREFRONT, image["url"]):
        _CHECK.assertEqual((await shopper.get(hidden)).status_code, 404)
    accessories = await _get(
        shopper, f"{_API}/products", params={"type": "accessory"},
    )
    _CHECK.assertEqual(accessories["items"], [])
    _CHECK.assertEqual(await _get(shopper, order_path), receipt)
    history = await _get(shopper, _ORDERS)
    _CHECK.assertEqual(
        [(item["id"], item["final_total_minor"]) for item in history],
        [(order_id, 5000)],
    )


@pytest.mark.asyncio
async def test_rejected_catalog_writes_change_nothing(app, clients):
    """FEAT-006/TASK-003/AC-003: bad input and wrong roles cannot publish."""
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
    denied = await shopper.patch(_PRODUCT, json={**version, "stock": 0})
    _CHECK.assertEqual(denied.status_code, 403)
    _CHECK.assertEqual(await _get(admin, f"{_ADMIN}/products"), [created])
    _CHECK.assertEqual(await _get(shopper, _STOREFRONT), original)
    _CHECK.assertEqual(
        [event["action"] for event in await _events(app, "product")],
        ["create"],
    )


@pytest.mark.asyncio
async def test_status_transitions_and_audit_propagate_atomically(app, clients):
    """FEAT-006/TASK-003/AC-003: reopen tracking with a stable receipt."""
    admin, shopper = clients
    await _create(admin)
    placed = await _place(shopper, await _quote(shopper, 1))
    order_id = placed.raise_for_status().json()["order_id"]
    detail = f"{_ADMIN}/orders/{order_id}"
    status_path = f"{detail}/status"
    tracking = f"{_ORDERS}/{order_id}"
    receipt = await _get(shopper, tracking)
    initial = await _get(admin, detail)
    advance = {
        "mode": "advance", "expected_status": "Placed",
        "expected_status_version": initial["status_version"],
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
    denied = await shopper.patch(status_path, json=advance)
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
    _CHECK.assertEqual(await _get(shopper, tracking), receipt)
    _CHECK.assertEqual(await _events(app, "order"), [])
    async with app.state.session_factory.begin() as database:
        await database.execute(text("DROP TRIGGER reject_order_audit"))

    packed = await admin.patch(status_path, json=advance)
    current = packed.raise_for_status().json()
    _CHECK.assertEqual(current["status"], "Packed")
    stale = await admin.patch(status_path, json=advance)
    _CHECK.assertEqual(stale.status_code, 409)
    _CHECK.assertEqual(stale.json()["code"], "stale_order_status")
    _CHECK.assertEqual(await _get(admin, detail), current)
    _CHECK.assertEqual(len(await _events(app, "order")), 1)
    shipped = await admin.patch(status_path, json={
        **advance, "expected_status": "Packed", "target_status": "Shipped",
        "expected_status_version": current["status_version"],
    })
    current = shipped.raise_for_status().json()
    _CHECK.assertEqual(current["status"], "Shipped")
    delivery = {
        **advance, "expected_status": "Shipped", "target_status": "Delivered",
        "expected_status_version": current["status_version"],
    }
    delivered = await admin.patch(status_path, json=delivery)
    current = delivered.raise_for_status().json()
    _CHECK.assertEqual(current["status"], "Delivered")

    terminal = {
        "expected_status": "Delivered", "target_status": "Shipped",
        "expected_status_version": current["status_version"],
    }
    blocked = await admin.patch(status_path, json={
        **terminal, "mode": "advance",
    })
    _CHECK.assertEqual(blocked.status_code, 422)
    _CHECK.assertEqual(await _get(shopper, tracking), {
        **receipt, "status": "Delivered",
    })
    corrected = await admin.patch(status_path, json={
        **terminal, "mode": "correction", "reason": _REASON,
    })
    saved = corrected.raise_for_status().json()
    _CHECK.assertEqual(saved["status_version"], initial["status_version"] + 4)
    correction, = saved["correction_history"]
    _CHECK.assertEqual(
        (correction["actor"], correction["old_status"],
         correction["new_status"], correction["reason"]),
        (_SUBJECT, "Delivered", "Shipped", _REASON),
    )
    events = await _events(app, "order")
    _CHECK.assertEqual(
        [(event["action"], event["before_data"]["status"],
          event["after_data"]["status"]) for event in events],
        [("advance", "Placed", "Packed"), ("advance", "Packed", "Shipped"),
         ("advance", "Shipped", "Delivered"),
         ("correction", "Delivered", "Shipped")],
    )
    reopened = (await shopper.get(tracking)).raise_for_status()
    _CHECK.assertEqual(reopened.headers["cache-control"], "private, no-store")
    _CHECK.assertEqual(reopened.json(), {**receipt, "status": "Shipped"})
    stale_version = await admin.patch(status_path, json=delivery)
    _CHECK.assertEqual(stale_version.status_code, 409, stale_version.text)
    _CHECK.assertEqual(stale_version.json()["code"], "stale_order_status")
    _CHECK.assertEqual(await _get(admin, detail), saved)
    _CHECK.assertEqual(await _get(shopper, tracking), reopened.json())
    _CHECK.assertEqual(await _events(app, "order"), events)
    history = await _get(shopper, _ORDERS)
    _CHECK.assertEqual(
        [(item["status"], item["final_total_minor"]) for item in history],
        [("Shipped", 2500)],
    )
