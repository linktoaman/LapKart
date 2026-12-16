"""Verify cart-scoped placement and replay on the local database."""

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from unittest import TestCase
from urllib.parse import urlsplit

import pytest
import pytest_asyncio
from cryptography.exceptions import InvalidTag
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import func, insert, select, update

from api.catalog.models import product
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    anonymous_order_submission,
    shopper_order,
)
from api.orders.tracking_credential import (
    ConfirmationReplay,
    matches_tracking_credential,
)

_CHECK = TestCase()
_DETAILS = {
    "customer_name": "Preview Shopper",
    "street": "42 Fictional Lane",
    "city": "Sample City",
    "postal_code": "00000",
}
_ORDERS = "/api/v1/checkout/orders"
_MOUSE = "/api/v1/cart/items/mouse"
_ORIGIN = "https://testserver"
_KEY_VALUE = "checkout-test-key"
_KEY = {"Idempotency-Key": _KEY_VALUE}


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Give contenders independent connections to a local database."""
    path = tmp_path / "orders.db"
    application = create_app(Settings(
        database_mode="local",
        database_url=SecretStr(f"sqlite+aiosqlite:///{path}"),
    ))
    async with application.router.lifespan_context(application):
        async with application.state.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
            await database.execute(insert(product).values(
                id="mouse", type="accessory", name="Mouse", price_minor=2500,
                stock=1, currency="USD", published=True,
            ))
        yield application


def _client(app: FastAPI) -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url=_ORIGIN,
        headers={"Origin": _ORIGIN},
    )


async def _prepare(client: AsyncClient) -> dict:
    (await client.post("/api/v1/cart/bootstrap")).raise_for_status()
    (await client.put(_MOUSE, json={"quantity": 1})).raise_for_status()
    quote = (await client.post("/api/v1/checkout/quote")).raise_for_status()
    return {
        "quote_reference": quote.json()["quote_reference"],
        "fictional_details": _DETAILS,
        "simulated_outcome": "success",
    }


async def _counts(app: FastAPI) -> tuple:
    tables = (
        anonymous_order, anonymous_order_line, anonymous_order_submission,
        shopper_order,
    )
    async with app.state.session_factory() as database:
        return tuple([
            await database.scalar(select(func.count()).select_from(table))
            for table in tables
        ])


@pytest.mark.asyncio
async def test_committed_key_replays_original_confirmation(app: FastAPI):
    """FEAT-004/TASK-002/AC-002: exact replay returns the private receipt."""
    async with _client(app) as owner, _client(app) as other:
        body = await _prepare(owner)
        await _prepare(other)
        first = await owner.post(_ORDERS, json=body, headers=_KEY)
        _CHECK.assertEqual(first.status_code, 201)
        confirmation = first.json()
        _CHECK.assertEqual(confirmation["status"], "Placed")
        _CHECK.assertEqual(confirmation["fictional_details"], _DETAILS)
        _CHECK.assertEqual(confirmation["receipt"], {
            "currency": "USD", "subtotal_minor": 2500, "discount_minor": 0,
            "total_minor": 2500, "lines": [{
                "product_id": "mouse", "name": "Mouse", "quantity": 1,
                "unit_price_minor": 2500, "line_total_minor": 2500,
            }],
        })
        link = urlsplit(confirmation["tracking_link"])
        order_id = confirmation["order_id"]
        _CHECK.assertEqual(link.path, f"/orders/{order_id}")
        _CHECK.assertFalse(link.query)
        _CHECK.assertTrue(link.fragment.startswith("credential="))
        credential = link.fragment.removeprefix("credential=")

        async with app.state.session_factory.begin() as database:
            saved = (await database.execute(select(anonymous_order))).one()
            submission = (await database.execute(
                select(anonymous_order_submission)
            )).one()
            _CHECK.assertEqual(submission.order_id, order_id)
            _CHECK.assertEqual(submission.cart_id, saved.cart_id)
            _CHECK.assertNotEqual(submission.key_hash, _KEY_VALUE)
            _CHECK.assertNotIn(credential.encode(),
                                submission.confirmation_ciphertext)
            _CHECK.assertTrue(matches_tracking_credential(
                order_id, credential, saved.tracking_verifier,
            ))
            _CHECK.assertFalse(matches_tracking_credential(
                "other-order", credential, saved.tracking_verifier,
            ))
            await database.execute(update(anonymous_order).values(
                status="Packed",
            ))
            await database.execute(update(product).values(
                stock=2, name="Repriced Mouse", price_minor=3000,
            ))

        cleared_cart = (await owner.get("/api/v1/cart")).json()
        _CHECK.assertEqual(cleared_cart["lines"], [])
        new_cart = (await owner.put(_MOUSE, json={"quantity": 2})).json()
        wrong_cart = await other.post(_ORDERS, json=body, headers=_KEY)
        _CHECK.assertEqual(wrong_cart.status_code, 409)
        _CHECK.assertEqual(wrong_cart.json()["code"], "stale_quote")
        _CHECK.assertNotIn(credential, wrong_cart.text)
        changed = {**body, "fictional_details": {
            **_DETAILS, "customer_name": f" {_DETAILS['customer_name']}",
        }}
        conflict = await owner.post(_ORDERS, json=changed, headers=_KEY)
        _CHECK.assertEqual(conflict.status_code, 409)
        _CHECK.assertEqual(conflict.json()["code"], "idempotency_key_conflict")
        _CHECK.assertNotIn(credential, conflict.text)

        replay = await owner.post(_ORDERS, json=body, headers=_KEY)
        _CHECK.assertEqual(replay.status_code, 201)
        _CHECK.assertEqual(replay.content, first.content)
        for response in (first, replay):
            _CHECK.assertEqual(response.headers["cache-control"],
                               "private, no-store")
        _CHECK.assertEqual(
            (await owner.get("/api/v1/cart")).json(), new_cart,
        )

    _CHECK.assertEqual(await _counts(app), (1, 1, 1, 0))
    async with app.state.session_factory() as database:
        _CHECK.assertEqual(await database.scalar(select(product.c.stock)), 2)


@pytest.mark.asyncio
async def test_decline_leaves_cart_order_and_stock_unchanged(app: FastAPI):
    """FEAT-004/TASK-002/AC-002: decline writes nothing; retry can place."""
    async with _client(app) as client:
        body = await _prepare(client)
        before = (await client.get("/api/v1/cart")).json()
        decline = await client.post(
            _ORDERS, json={**body, "simulated_outcome": "decline"},
            headers=_KEY,
        )
        _CHECK.assertEqual(decline.status_code, 409)
        _CHECK.assertEqual(decline.json()["code"], "simulated_decline")
        _CHECK.assertEqual(await _counts(app), (0, 0, 0, 0))
        _CHECK.assertEqual((await client.get("/api/v1/cart")).json(), before)
        async with app.state.session_factory() as database:
            _CHECK.assertEqual(
                await database.scalar(select(product.c.stock)), 1,
            )
        placed = await client.post(
            _ORDERS, json=body, headers={"Idempotency-Key": "new-key"},
        )
        _CHECK.assertEqual(placed.status_code, 201)
        _CHECK.assertEqual(await _counts(app), (1, 1, 1, 0))


@pytest.mark.asyncio
async def test_competing_carts_do_not_oversell(app: FastAPI):
    """FEAT-004/TASK-002/AC-002: only one cart claims the last unit."""
    async with _client(app) as first, _client(app) as second:
        first_body = await _prepare(first)
        second_body = await _prepare(second)
        outcomes = await asyncio.gather(
            first.post(_ORDERS, json=first_body, headers=_KEY),
            second.post(_ORDERS, json=second_body, headers=_KEY),
        )
        _CHECK.assertEqual(
            sorted(outcome.status_code for outcome in outcomes), [201, 409],
        )
        for client, outcome in zip((first, second), outcomes, strict=True):
            lines = (await client.get("/api/v1/cart")).json()["lines"]
            if outcome.status_code == 201:
                _CHECK.assertEqual(lines, [])
            else:
                _CHECK.assertEqual(outcome.json()["code"], "stock_conflict")
                _CHECK.assertEqual(lines[0]["quantity"], 1)
    _CHECK.assertEqual(await _counts(app), (1, 1, 1, 0))
    async with app.state.session_factory() as database:
        _CHECK.assertEqual(await database.scalar(select(product.c.stock)), 0)


@pytest.mark.asyncio
async def test_invalid_fields_do_not_place_or_echo_input(app: FastAPI):
    """FEAT-004/TASK-002/AC-002: invalid details cannot place an order."""
    async with _client(app) as client:
        body = await _prepare(client)
        invalid = {**body, "fictional_details": {
            **_DETAILS, "unexpected_field": "unapproved input",
        }}
        response = await client.post(_ORDERS, json=invalid, headers=_KEY)
    _CHECK.assertEqual(response.status_code, 422)
    _CHECK.assertEqual(response.json()["code"], "invalid_details")
    _CHECK.assertEqual(response.json()["fields"], {"body": "invalid"})
    _CHECK.assertNotIn("unapproved input", response.text)
    _CHECK.assertEqual(await _counts(app), (0, 0, 0, 0))


def test_replay_ciphertext_is_bound_to_cart_key_request_and_order():
    """FEAT-004/TASK-002/AC-002: all four replay bindings authenticate."""
    binding = ("cart", "key-hash", "request-hash", "order")
    original = ConfirmationReplay(*binding, allow_preview_key=True)
    ciphertext = original.seal(b"confirmation")
    _CHECK.assertEqual(original.open(ciphertext), b"confirmation")
    for index in range(len(binding)):
        different = list(binding)
        different[index] = "changed"
        other = ConfirmationReplay(*different, allow_preview_key=True)
        with pytest.raises(InvalidTag):
            other.open(ciphertext)
