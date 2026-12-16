"""Verify shopper history against committed order and catalog changes."""

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from unittest import TestCase

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import insert, update

from api.access.guards import SESSION_COOKIE
from api.access.service import (
    Identity,
    create_session,
    csrf_token,
    provision_invite,
)
from api.catalog.models import product
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.orders.models import shopper_order

_ORDERS = "/api/v1/orders"
_DETAILS = {
    "customer_name": "Avery Example",
    "street": "42 Fictional Lane",
    "city": "Sample City",
    "postal_code": "00000",
}


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Provide an isolated catalog and real checkout/read transactions."""
    path = tmp_path / "history.db"
    application = create_app(Settings(
        database_mode="local",
        database_url=SecretStr(f"sqlite+aiosqlite:///{path}"),
    ))
    async with application.router.lifespan_context(application):
        async with application.state.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
            await database.execute(insert(product).values(
                id="mouse", type="accessory", name="Original Mouse",
                price_minor=2500, stock=10, currency="USD", published=True,
            ))
        yield application


async def _new_session(
    app: FastAPI, email: str, previous: str | None = None,
) -> str:
    async with app.state.session_factory.begin() as database:
        shopper_id = await provision_invite(database, email)
        return await create_session(
            database, Identity(role="shopper", shopper_id=shopper_id),
            old_secret=previous, ttl=600,
        )


def _client(app: FastAPI, secret: str) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="https://testserver",
        cookies={SESSION_COOKIE: secret},
        headers={"X-CSRF-Token": csrf_token(secret)},
    )


async def _place(client: AsyncClient, key: str, quantity: int = 1) -> str:
    cart = await client.put(
        "/api/v1/cart/items/mouse", json={"quantity": quantity},
    )
    cart.raise_for_status()
    quote = await client.post("/api/v1/checkout/quote", json={})
    quote.raise_for_status()
    placement = await client.post(
        "/api/v1/checkout/orders", headers={"Idempotency-Key": key},
        json={
            "quote_reference": quote.json()["quote_reference"],
            "fictional_details": _DETAILS,
            "simulated_outcome": "success",
        },
    )
    TestCase().assertEqual(placement.status_code, 201, placement.text)
    return placement.json()["order_id"]


@pytest.mark.asyncio
async def test_snapshot_and_status_change_independently(app: FastAPI) -> None:
    """FEAT-005/TASK-003/AC-003: read stable receipts and live status."""
    check = TestCase()
    email = "owner@example.test"
    original = await _new_session(app, email)
    async with _client(app, original) as checkout:
        order_id = await _place(checkout, "first-checkout", quantity=2)
        detail_path = f"{_ORDERS}/{order_id}"
        async with app.state.session_factory.begin() as database:
            await database.execute(
                update(shopper_order).where(shopper_order.c.id == order_id)
                .values(placed_at=datetime(2024, 1, 1, tzinfo=UTC))
            )
        receipt = (await checkout.get(detail_path)).raise_for_status().json()
        summary = {
            "id": order_id, "status": "Placed", "final_total_minor": 5000,
            "currency": "USD", "placed_at": receipt["placed_at"],
        }
        expected = {
            **summary,
            "subtotal_minor": 5000,
            "discount_minor": 0,
            "fictional_details": _DETAILS,
            "lines": [{
                "product_id": "mouse", "name": "Original Mouse",
                "quantity": 2, "unit_price_minor": 2500,
            }],
        }
        check.assertEqual(receipt, expected)

        async with app.state.session_factory.begin() as database:
            await database.execute(
                update(product).where(product.c.id == "mouse")
                .values(name="Repriced Mouse", price_minor=7100)
            )
        newer_id = await _place(checkout, "second-checkout")
        check.assertEqual((await checkout.get(detail_path)).json(), expected)

        async with app.state.session_factory.begin() as database:
            await database.execute(
                update(product).where(product.c.id == "mouse")
                .values(published=False)
            )
        replacement = await _new_session(app, email, previous=original)
        check.assertEqual((await checkout.get(detail_path)).status_code, 401)

    async with _client(app, replacement) as returning:
        history = (await returning.get(_ORDERS)).raise_for_status().json()
        check.assertEqual([order["id"] for order in history], [
            newer_id, order_id,
        ])
        check.assertEqual(history[0]["final_total_minor"], 7100)
        check.assertEqual(history[1], summary)
        check.assertEqual((await returning.get(detail_path)).json(), expected)

        # FEAT-006 routes are not mounted yet. Seed only committed status.
        for status in ("Packed", "Placed"):
            async with app.state.session_factory.begin() as database:
                await database.execute(
                    update(shopper_order).where(shopper_order.c.id == order_id)
                    .values(status=status)
                )
            detail_response = await returning.get(detail_path)
            history_response = await returning.get(_ORDERS)
            for response in (detail_response, history_response):
                response.raise_for_status()
                check.assertEqual(
                    response.headers["cache-control"], "private, no-store",
                )
            check.assertEqual(detail_response.json(), {
                **expected, "status": status,
            })
            check.assertEqual(history_response.json(), [
                history[0], {**summary, "status": status},
            ])


@pytest.mark.asyncio
async def test_other_shopper_cannot_distinguish_missing_order(
    app: FastAPI,
) -> None:
    """FEAT-005/TASK-003/AC-003: isolate receipts and live statuses."""
    check = TestCase()
    owner = await _new_session(app, "receipt-owner@example.test")
    visitor = await _new_session(app, "visitor@example.test")
    async with _client(app, owner) as checkout:
        owned_id = await _place(checkout, "owner-checkout")
    async with _client(app, visitor) as shopper:
        visitor_id = await _place(shopper, "visitor-checkout")
        history = (await shopper.get(_ORDERS)).raise_for_status().json()
        check.assertEqual([order["id"] for order in history], [visitor_id])
        hidden = await shopper.get(f"{_ORDERS}/{owned_id}")
        unknown = await shopper.get(f"{_ORDERS}/{'0' * 32}")

    errors = []
    for response in (hidden, unknown):
        check.assertEqual(response.status_code, 404)
        check.assertEqual(response.headers["cache-control"], "no-store")
        error = response.json()
        check.assertTrue(error.pop("correlation_id"))
        check.assertEqual(set(error), {"code", "message"})
        errors.append(error)
    check.assertEqual(*errors)
