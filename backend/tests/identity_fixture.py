"""Inject commerce actors only into in-process HTTP tests."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar
from uuid import uuid4

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.types import Receive, Scope, Send

from api.access.guards import Identity, optional_identity
from api.catalog.models import product
from api.orders.models import order_line, shopper_order

_actor: ContextVar[Identity | None] = ContextVar("test_actor", default=None)


async def _fixture_actor() -> Identity | None:
    return _actor.get()


@asynccontextmanager
async def fixture_client(
    app: FastAPI, actor: Identity | None = None,
) -> AsyncIterator[AsyncClient]:
    """Bind an actor to a client without adding credentials or routes."""
    previous = app.dependency_overrides.get(optional_identity)
    app.dependency_overrides[optional_identity] = _fixture_actor

    async def dispatch(scope: Scope, receive: Receive, send: Send) -> None:
        token = _actor.set(actor)
        try:
            await app(scope, receive, send)
        finally:
            _actor.reset(token)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=dispatch),
            base_url="https://testserver",
        ) as client:
            yield client
    finally:
        if previous is None:
            app.dependency_overrides.pop(optional_identity, None)
        else:
            app.dependency_overrides[optional_identity] = previous


async def seed_historical_order(
    database: AsyncSession, shopper_id: str, product_id: str,
    quantity: int, details: dict[str, str],
) -> str:
    """Seed an isolated legacy receipt without calling anonymous checkout."""
    listing = (await database.execute(
        select(product).where(product.c.id == product_id)
    )).one()
    order_id = uuid4().hex
    total = listing.price_minor * quantity
    await database.execute(insert(shopper_order).values(
        id=order_id, shopper_id=shopper_id, status="Placed",
        fictional_details=details, currency=listing.currency,
        subtotal_minor=total, discount_minor=0, total_minor=total,
    ))
    await database.execute(insert(order_line).values(
        order_id=order_id, product_id=product_id, name=listing.name,
        quantity=quantity, unit_price_minor=listing.price_minor,
    ))
    await database.execute(update(product).where(
        product.c.id == product_id,
    ).values(stock=product.c.stock - quantity, version=product.c.version + 1))
    return order_id
