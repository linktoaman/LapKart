"""Verify order placement against independent database transactions."""

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from unittest import TestCase

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import func, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.guards import SESSION_COOKIE
from api.access.service import (
    Identity,
    create_session,
    csrf_token,
    provision_invite,
)
from api.cart.service import read_cart, set_quantity
from api.catalog.models import product
from api.checkout.quote import issue_quote
from api.checkout.schemas import PlacementRequest, PlacementResult
from api.checkout.service import place_order
from api.config import Settings
from api.db import Base
from api.errors import ApiError
from api.main import create_app
from api.orders.models import order_line, order_submission, shopper_order
from api.orders.service import read_order

_DETAILS = {
    "customer_name": " Preview Shopper ",
    "street": "42 Fictional Lane",
    "city": "Sample City",
    "postal_code": "00000",
}


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Give checkout contenders independent database connections."""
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
                stock=2, currency="USD", published=True,
            ))
        yield application


@pytest.fixture
def sessions(app: FastAPI) -> async_sessionmaker[AsyncSession]:
    """Use the same transaction configuration as the route."""
    return app.state.session_factory


async def _prepare(sessions, address, quantity=1):
    async with sessions.begin() as database:
        owner = await provision_invite(database, address)
        await set_quantity(database, owner, "mouse", quantity)
        reviewed = await issue_quote(database, owner)
    return owner, PlacementRequest(
        quote_reference=reviewed.quote_reference,
        fictional_details=_DETAILS,
        simulated_outcome="success",
    )


async def _submit(sessions, owner, payload, key="test-key") -> PlacementResult:
    async with sessions.begin() as database:
        return await place_order(database, owner, key, payload)


async def _order_counts(database: AsyncSession) -> list[int]:
    return [
        await database.scalar(select(func.count()).select_from(table))
        for table in (shopper_order, order_line, order_submission)
    ]


@pytest.mark.asyncio
async def test_committed_key_is_replayed_without_duplicate_writes(sessions):
    """FEAT-004, TASK-002, AC-002: concurrent replay produces one order."""
    check = TestCase()
    owner, payload = await _prepare(sessions, "replay@example.test")
    first, second = await asyncio.gather(
        _submit(sessions, owner, payload), _submit(sessions, owner, payload),
    )
    check.assertEqual(second, first)
    async with sessions.begin() as database:
        check.assertEqual((await read_cart(database, owner)).lines, [])
        await set_quantity(database, owner, "mouse", 1)
        await database.execute(update(product).values(
            name="Updated Mouse", price_minor=3000,
        ))

    normalized = PlacementRequest.model_validate({
        **payload.model_dump(),
        "fictional_details": {
            **_DETAILS,
            "customer_name": "  Preview Shopper",
        },
    })
    check.assertEqual(await _submit(sessions, owner, normalized), first)
    changed = payload.model_copy(update={"simulated_outcome": "decline"})
    with pytest.raises(ApiError) as conflict:
        await _submit(sessions, owner, changed)
    check.assertEqual(conflict.value.code, "idempotency_key_conflict")
    async with sessions() as database:
        check.assertEqual(await _order_counts(database), [1, 1, 1])
        check.assertEqual(await database.scalar(select(product.c.stock)), 1)
        later_cart = await read_cart(database, owner)
        check.assertEqual(later_cart.lines[0].quantity, 1)
        saved = (await database.execute(select(shopper_order))).one()
        line = (await database.execute(select(order_line))).one()
        check.assertEqual(saved.id, first.order_id)
        check.assertEqual(saved.status, "Placed")
        check.assertEqual(
            saved.fictional_details["customer_name"], "Preview Shopper",
        )
        check.assertEqual((saved.total_minor, saved.currency), (2500, "USD"))
        check.assertEqual((line.name, line.quantity, line.unit_price_minor), (
            "Mouse", 1, 2500,
        ))


@pytest.mark.asyncio
async def test_rejection_and_rollback_leave_no_partial_order(sessions):
    """FEAT-004, TASK-002, AC-002: rejected writes preserve cart and stock."""
    check = TestCase()
    owner, payload = await _prepare(sessions, "rollback@example.test")
    async with sessions() as database:
        original = await read_cart(database, owner)
    declined = payload.model_copy(update={"simulated_outcome": "decline"})
    with pytest.raises(ApiError) as decline:
        await _submit(sessions, owner, declined)
    check.assertEqual(decline.value.code, "simulated_decline")
    async with sessions() as database:
        check.assertEqual(await read_cart(database, owner), original)
        check.assertEqual(await _order_counts(database), [0, 0, 0])

    async with sessions.begin() as database:
        await database.execute(update(product).values(price_minor=3000))
    with pytest.raises(ApiError) as stale:
        await _submit(sessions, owner, payload)
    check.assertEqual(stale.value.code, "stale_quote")
    check.assertEqual(stale.value.items, [
        {"product_id": "mouse", "issue": "review_required"},
    ])

    async with sessions.begin() as database:
        before = await read_cart(database, owner)
        reviewed = await issue_quote(database, owner)
    refreshed = payload.model_copy(update={
        "quote_reference": reviewed.quote_reference,
    })
    with pytest.raises(RuntimeError, match="abort transaction"):
        async with sessions.begin() as database:
            await place_order(database, owner, "test-key", refreshed)
            raise RuntimeError("abort transaction")

    async with sessions() as database:
        check.assertEqual(await _order_counts(database), [0, 0, 0])
        check.assertEqual(await database.scalar(select(product.c.stock)), 2)
        check.assertEqual(await read_cart(database, owner), before)
    placed = await _submit(sessions, owner, refreshed)
    check.assertEqual(placed.status, "Placed")


@pytest.mark.asyncio
async def test_competing_shoppers_do_not_oversell(sessions):
    """FEAT-004, TASK-002, AC-002: a stock rejection writes no order."""
    check = TestCase()
    first = await _prepare(sessions, "first@example.test", quantity=2)
    second = await _prepare(sessions, "second@example.test", quantity=2)
    outcomes = await asyncio.gather(
        _submit(sessions, *first), _submit(sessions, *second),
        return_exceptions=True,
    )
    rejected = [value for value in outcomes if isinstance(value, ApiError)]
    check.assertEqual(len(rejected), 1)
    check.assertEqual(rejected[0].code, "stock_conflict")
    check.assertEqual(rejected[0].items, [{
        "product_id": "mouse", "issue": "insufficient_stock",
        "allowed_quantity": "0", "available_quantity": "0",
    }])
    async with sessions() as database:
        check.assertEqual(await _order_counts(database), [1, 1, 1])
        check.assertEqual(await database.scalar(select(product.c.stock)), 0)


@pytest.mark.asyncio
async def test_checkout_rejects_unexpected_input(app, sessions):
    """FEAT-004, TASK-002, AC-002: invalid inputs never reach placement."""
    check = TestCase()
    owner, payload = await _prepare(sessions, "invalid@example.test")
    async with sessions.begin() as database:
        secret = await create_session(
            database, Identity(role="shopper", shopper_id=owner),
            old_secret=None, ttl=600,
        )
    body = payload.model_dump()
    body["fictional_details"]["unexpected_field"] = "unapproved input"
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://testserver",
    ) as client:
        client.cookies.set(SESSION_COOKIE, secret)
        response = await client.post(
            "/api/v1/checkout/orders", json=body,
            headers={
                "X-CSRF-Token": csrf_token(secret),
                "Idempotency-Key": "key",
            },
        )
    check.assertEqual(response.status_code, 422)
    check.assertEqual(response.json()["code"], "invalid_details")
    check.assertEqual(response.json()["fields"], {"body": "invalid"})
    check.assertNotIn("unapproved input", response.text)
    async with sessions() as database:
        check.assertEqual(await _order_counts(database), [0, 0, 0])


@pytest.mark.asyncio
async def test_owned_snapshot_survives_unlisting(sessions):
    """FEAT-005/TASK-001/AC-001: unlisting preserves the owned snapshot."""
    check = TestCase()
    owner, payload = await _prepare(sessions, "snapshot@example.test", 2)
    placed = await _submit(sessions, owner, payload)
    async with sessions.begin() as database:
        await database.execute(update(product).values(
            published=False, name="New catalog name", price_minor=6900,
        ))

    async with sessions() as database:
        receipt = await read_order(database, owner, placed.order_id)
    check.assertEqual(receipt.id, placed.order_id)
    check.assertEqual(receipt.subtotal_minor, 5000)
    check.assertEqual(receipt.discount_minor, 0)
    check.assertEqual(receipt.final_total_minor, 5000)
    check.assertEqual(receipt.lines[0].model_dump(), {
        "product_id": "mouse", "name": "Mouse", "quantity": 2,
        "unit_price_minor": 2500,
    })
    check.assertEqual(
        receipt.fictional_details.customer_name, "Preview Shopper",
    )


@pytest.mark.asyncio
async def test_order_routes_are_private_and_show_committed_status(
    app, sessions,
):
    """FEAT-005/TASK-001: verify the private list and detail contract."""
    check = TestCase()
    owner, payload = await _prepare(sessions, "owner@example.test")
    placed = await _submit(sessions, owner, payload)
    other, other_payload = await _prepare(sessions, "other@example.test")
    other_order = await _submit(sessions, other, other_payload)
    detail_path = f"/api/v1/orders/{placed.order_id}"
    async with sessions.begin() as database:
        secret = await create_session(
            database, Identity(role="shopper", shopper_id=owner),
            old_secret=None, ttl=600,
        )
        await database.execute(
            update(shopper_order).where(shopper_order.c.id == placed.order_id)
            .values(status="Cancelled", fictional_details={
                **payload.fictional_details.model_dump(),
                "email": "owner@example.test", "audit_reason": "internal",
            })
        )

    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://testserver",
    ) as client:
        check.assertEqual((await client.get(detail_path)).status_code, 401)
        client.cookies.set(SESSION_COOKIE, secret)
        summary = await client.get("/api/v1/orders")
        detail = await client.get(detail_path)
        hidden = await client.get(f"/api/v1/orders/{other_order.order_id}")
        missing = await client.get("/api/v1/orders/unknown")

    check.assertEqual((summary.status_code, detail.status_code), (200, 200))
    for response in (summary, detail):
        check.assertEqual(
            response.headers["cache-control"], "private, no-store",
        )
    check.assertEqual(summary.json(), [{
        "id": placed.order_id, "status": "Cancelled",
        "final_total_minor": 2500, "currency": "USD",
        "placed_at": detail.json()["placed_at"],
    }])
    check.assertEqual(detail.json()["status"], "Cancelled")
    check.assertEqual(
        detail.json()["fictional_details"],
        payload.fictional_details.model_dump(),
    )
    for response in (hidden, missing):
        check.assertEqual(response.status_code, 404)
        check.assertEqual(response.headers["cache-control"], "no-store")
    hidden_error, missing_error = hidden.json(), missing.json()
    hidden_error.pop("correlation_id")
    missing_error.pop("correlation_id")
    check.assertEqual(hidden_error, missing_error)
