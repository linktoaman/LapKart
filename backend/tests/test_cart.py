"""Verify persistent carts and review binding with the local database."""

from collections.abc import AsyncIterator
from pathlib import Path
from unittest import TestCase

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.guards import SESSION_COOKIE
from api.access.service import (
    Identity,
    create_session,
    csrf_token,
    provision_invite,
)
from api.cart.service import read_cart, remove_item, set_quantity
from api.catalog.models import product
from api.checkout.quote import issue_quote, validate_quote
from api.config import Settings
from api.db import Base
from api.errors import ApiError
from api.main import create_app


@pytest_asyncio.fixture
async def cart_app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Use a file database and independent transactions for each operation."""
    app = create_app(Settings(
        database_mode="local",
        database_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'cart.db'}"),
    ))
    async with app.router.lifespan_context(app):
        async with app.state.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
            await connection.execute(insert(product), [
                {"id": "laptop", "type": "laptop", "name": "Laptop",
                 "price_minor": 100_000, "currency": "USD", "stock": 4,
                 "published": True},
                {"id": "mouse", "type": "accessory", "name": "Mouse",
                 "price_minor": 2500, "currency": "USD", "stock": 5,
                 "published": True},
            ])
        yield app


@pytest.fixture
def sessions(cart_app: FastAPI) -> async_sessionmaker[AsyncSession]:
    """Share the application's database across HTTP and setup transactions."""
    return cart_app.state.session_factory


@pytest.mark.asyncio
async def test_reopen_cart_uses_current_prices_and_stock(sessions):
    """FEAT-004, TASK-001, AC-001: reopen and reprice persisted lines.

    Report stale stock, exclude invalid lines, and allow their removal.
    """
    check = TestCase()
    async with sessions.begin() as database:
        owner = await provision_invite(database, "owner@example.test")
        other = await provision_invite(database, "other@example.test")
        await set_quantity(database, owner, "laptop", 2)
        original = await set_quantity(database, owner, "mouse", 3)
        check.assertEqual(original.total_minor, 207_500)
        stock = await database.scalar(select(product.c.stock).where(
            product.c.id == "laptop",
        ))
        check.assertEqual(stock, 4)

    async with sessions.begin() as database:
        await database.execute(update(product).where(
            product.c.id == "laptop",
        ).values(stock=1, price_minor=90_000))
        await database.execute(update(product).where(
            product.c.id == "mouse",
        ).values(price_minor=3100))

    async with sessions.begin() as database:
        reopened = await read_cart(database, owner)
        check.assertEqual(original.revision, 2)
        check.assertEqual(reopened.revision, original.revision)
        check.assertEqual(reopened.currency, "USD")
        check.assertEqual(reopened.subtotal_minor, 9300)
        check.assertEqual(reopened.total_minor, 9300)
        check.assertEqual(reopened.discount_minor, 0)
        laptop, mouse = reopened.lines
        check.assertEqual(laptop.model_dump(), {
            "product_id": "laptop", "name": "Laptop", "quantity": 2,
            "unit_price_minor": 90_000, "line_total_minor": 180_000,
            "available": False, "issue": "insufficient_stock",
        })
        check.assertTrue(mouse.available)
        check.assertEqual(mouse.line_total_minor, 9300)
        check.assertFalse((await remove_item(database, other, "laptop")).lines)

    with pytest.raises(ApiError) as conflict:
        async with sessions.begin() as database:
            await set_quantity(database, owner, "laptop", 3)
    check.assertEqual(conflict.value.status_code, 409)
    check.assertEqual(conflict.value.items, [{
        "product_id": "laptop", "issue": "insufficient_stock",
        "allowed_quantity": "1", "available_quantity": "1",
    }])

    async with sessions.begin() as database:
        await database.execute(update(product).where(
            product.c.id == "laptop",
        ).values(stock=0, currency="EUR"))

    async with sessions.begin() as database:
        reopened = await read_cart(database, owner)
        check.assertEqual(reopened.currency, "USD")
        check.assertEqual(reopened.lines[0].issue, "currency_mismatch")
        check.assertIsNone(reopened.lines[0].line_total_minor)
        check.assertTrue(reopened.lines[1].available)
        check.assertEqual(reopened.total_minor, 9300)
        updated = await set_quantity(database, owner, "mouse", 4)
        check.assertEqual(updated.total_minor, 12_400)
        repaired = await remove_item(database, owner, "laptop")
        check.assertEqual(repaired.revision, 4)
        remaining = [line.product_id for line in repaired.lines]
        check.assertEqual(remaining, ["mouse"])
        empty = await remove_item(database, owner, "mouse")
        check.assertIsNone(empty.currency)
        await database.execute(update(product).where(
            product.c.id == "laptop",
        ).values(stock=2))
        replacement = await set_quantity(database, owner, "laptop", 1)
        check.assertEqual(replacement.currency, "EUR")


@pytest.mark.asyncio
async def test_quote_cannot_be_reused_across_owners_or_changes(sessions):
    """Reject a review when ownership, prices, or the cart change."""
    check = TestCase()
    async with sessions.begin() as database:
        owner = await provision_invite(database, "owner@example.test")
        other = await provision_invite(database, "other@example.test")
        await set_quantity(database, owner, "mouse", 1)
        await set_quantity(database, other, "mouse", 1)
        quote = await issue_quote(database, owner)
        reviewed = await validate_quote(database, owner, quote.quote_reference)
        check.assertEqual(reviewed.total_minor, 2500)

    with pytest.raises(ApiError) as wrong_owner:
        async with sessions.begin() as database:
            await validate_quote(database, other, quote.quote_reference)
    check.assertEqual(
        wrong_owner.value.fields, {"quote_reference": "review_required"},
    )

    async with sessions.begin() as database:
        await database.execute(update(product).where(
            product.c.id == "mouse",
        ).values(price_minor=3200))

    with pytest.raises(ApiError) as changed_price:
        async with sessions.begin() as database:
            await validate_quote(database, owner, quote.quote_reference)
    check.assertEqual(changed_price.value.status_code, 409)

    async with sessions.begin() as database:
        updated = await issue_quote(database, owner)
        await set_quantity(database, owner, "mouse", 2)
        await set_quantity(database, owner, "mouse", 1)

    with pytest.raises(ApiError) as changed_revision:
        async with sessions.begin() as database:
            await validate_quote(database, owner, updated.quote_reference)
    check.assertEqual(changed_revision.value.status_code, 409)

    async with sessions.begin() as database:
        await database.execute(update(product).where(
            product.c.id == "mouse",
        ).values(published=False))
        retained = await read_cart(database, owner)
        check.assertEqual(retained.lines[0].issue, "product_unavailable")
        check.assertIsNone(retained.lines[0].line_total_minor)

    with pytest.raises(ApiError) as invalid_cart:
        async with sessions.begin() as database:
            await issue_quote(database, owner)
    check.assertEqual(invalid_cart.value.items, [{
        "product_id": "mouse", "issue": "product_unavailable",
        "allowed_quantity": "0", "available_quantity": "0",
    }])


@pytest.mark.asyncio
async def test_authenticated_cart_reopens_after_stock_drop(cart_app, sessions):
    """FEAT-004, TASK-001, AC-001: reopen over HTTP and report live stock."""
    check = TestCase()
    async with sessions.begin() as database:
        owner = await provision_invite(database, "shopper@example.test")
        secret = await create_session(
            database, Identity(role="shopper", shopper_id=owner),
            old_secret=None, ttl=600,
        )

    cart_url = "/api/v1/cart"
    item_url = f"{cart_url}/items/laptop"
    async with AsyncClient(
        transport=ASGITransport(app=cart_app), base_url="https://testserver",
    ) as client:
        check.assertEqual((await client.get(cart_url)).status_code, 401)
        client.cookies.set(SESSION_COOKIE, secret)
        headers = {"X-CSRF-Token": csrf_token(secret)}
        invalid = await client.put(
            item_url, json={"quantity": "2"}, headers=headers,
        )
        check.assertEqual(invalid.status_code, 422)
        updated = await client.put(
            item_url, json={"quantity": 2}, headers=headers,
        )
        check.assertEqual(updated.status_code, 200)
        check.assertEqual(updated.json()["total_minor"], 200_000)

        async with sessions.begin() as database:
            await database.execute(update(product).where(
                product.c.id == "laptop",
            ).values(stock=1, price_minor=90_000))

        reopened = await client.get(cart_url)
        check.assertEqual(reopened.status_code, 200)
        check.assertEqual(reopened.json(), {
            "revision": 1, "currency": "USD", "subtotal_minor": 0,
            "discount_minor": 0, "total_minor": 0,
            "lines": [{
                "product_id": "laptop", "name": "Laptop", "quantity": 2,
                "unit_price_minor": 90_000, "line_total_minor": 180_000,
                "available": False, "issue": "insufficient_stock",
            }],
        })
        increase = await client.put(
            item_url, json={"quantity": 3}, headers=headers,
        )
        quote = await client.post("/api/v1/checkout/quote", headers=headers)
        for conflict in (increase, quote):
            check.assertEqual(conflict.status_code, 409)
            check.assertEqual(conflict.json()["code"], "conflict")
            check.assertEqual(conflict.json()["items"], [{
                "product_id": "laptop", "issue": "insufficient_stock",
                "allowed_quantity": "1", "available_quantity": "1",
            }])
            check.assertEqual(
                conflict.json()["correlation_id"],
                conflict.headers["X-Correlation-ID"],
            )


@pytest.mark.asyncio
async def test_cart_persists_after_shopper_reauthenticates(cart_app, sessions):
    """FEAT-004 TASK-004: check arithmetic, validation and session rotation."""
    check = TestCase()
    async with sessions.begin() as database:
        owner = await provision_invite(database, "returning@example.test")
        identity = Identity(role="shopper", shopper_id=owner)
        first = await create_session(database, identity, None, ttl=600)

    cart_url = "/api/v1/cart"
    laptop_url = f"{cart_url}/items/laptop"
    mouse_url = f"{cart_url}/items/mouse"
    transport = ASGITransport(app=cart_app)
    async with AsyncClient(
        transport=transport, base_url="https://testserver",
    ) as client:
        client.cookies.set(SESSION_COOKIE, first)
        headers = {"X-CSRF-Token": csrf_token(first)}
        (await client.put(
            laptop_url, json={"quantity": 2}, headers=headers,
        )).raise_for_status()
        mixed = await client.put(
            mouse_url, json={"quantity": 3}, headers=headers,
        )
        check.assertEqual(mixed.status_code, 200)
        original = mixed.json()
        check.assertEqual(original["subtotal_minor"], 207_500)
        check.assertEqual(original["discount_minor"], 0)
        check.assertEqual(original["total_minor"], 207_500)
        check.assertEqual({
            line["product_id"]: line["line_total_minor"]
            for line in original["lines"]
        }, {"laptop": 200_000, "mouse": 7500})

        for quantity in (0, -1, 1.5, True, "2"):
            with check.subTest(quantity=quantity):
                invalid = await client.put(
                    laptop_url, json={"quantity": quantity}, headers=headers,
                )
                check.assertEqual(invalid.status_code, 422)
                check.assertEqual((await client.get(cart_url)).json(),
                                  original)

        async with sessions.begin() as database:
            second = await create_session(database, identity, first, ttl=600)
        check.assertEqual((await client.get(cart_url)).status_code, 401)

    async with AsyncClient(
        transport=transport, base_url="https://testserver",
    ) as client:
        client.cookies.set(SESSION_COOKIE, second)
        headers = {"X-CSRF-Token": csrf_token(second)}
        reopened = await client.get(cart_url)
        check.assertEqual(reopened.status_code, 200)
        check.assertEqual(reopened.json(), original)
        changed = await client.put(
            mouse_url, json={"quantity": 1}, headers=headers,
        )
        check.assertEqual(changed.status_code, 200)
        check.assertEqual(changed.json()["total_minor"], 202_500)
        removed = await client.delete(laptop_url, headers=headers)
        check.assertEqual(removed.status_code, 200)
        check.assertEqual(removed.json()["total_minor"], 2500)
        emptied = await client.delete(mouse_url, headers=headers)
        check.assertEqual(emptied.status_code, 200)
        check.assertEqual(emptied.json()["lines"], [])
        check.assertEqual(emptied.json()["total_minor"], 0)
        quote = await client.post("/api/v1/checkout/quote", headers=headers)
        check.assertEqual(quote.status_code, 409)
        check.assertEqual(quote.json()["fields"], {"cart": "empty"})
