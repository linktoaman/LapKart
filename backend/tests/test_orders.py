"""Verify the private tracking contract against placed orders."""

import logging
from collections.abc import AsyncIterator
from pathlib import Path
from unittest import TestCase
from unittest.mock import AsyncMock
from urllib.parse import urlsplit

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient, Response
from pydantic import SecretStr
from sqlalchemy import insert, update
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.credential import CART_COOKIE
from api.catalog.models import product
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.opaque import new_secret
from api.orders.dependencies import require_tracking_binding
from api.orders.exceptions import TrackingUnavailable
from api.orders.models import anonymous_order
from api.orders.tracking_credential import tracking_verifier

_CHECK = TestCase()
_ORDERS = "/api/v1/orders"
_CONFIRMATION = "/api/v1/checkout/orders"
_ORIGIN = "https://testserver"
_HEADER = "X-Tracking-Credential"
_IDEMPOTENCY_KEY = "test-private-placement"
_DETAILS = {
    "customer_name": "Avery Example",
    "street": "42 Fictional Lane",
    "city": "Sample City",
    "postal_code": "00000",
}


@pytest_asyncio.fixture
async def app(tmp_path: Path) -> AsyncIterator[FastAPI]:
    """Provide an isolated catalog and committed checkout reads."""
    path = tmp_path / "tracking.db"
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


def _client(app: FastAPI) -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url=_ORIGIN)


def _check_privacy_headers(response: Response) -> None:
    _CHECK.assertEqual(response.headers["cache-control"], "private, no-store")
    _CHECK.assertEqual(response.headers["referrer-policy"], "no-referrer")


async def _place_order(client: AsyncClient) -> tuple[str, str]:
    origin = {"Origin": _ORIGIN}
    (await client.post(
        "/api/v1/cart/bootstrap", headers=origin,
    )).raise_for_status()
    (await client.put(
        "/api/v1/cart/items/mouse", json={"quantity": 2}, headers=origin,
    )).raise_for_status()
    quote = (await client.post(
        "/api/v1/checkout/quote", headers=origin,
    )).raise_for_status().json()
    response = (await client.post(
        _CONFIRMATION,
        json={
            "quote_reference": quote["quote_reference"],
            "fictional_details": _DETAILS,
            "simulated_outcome": "success",
        },
        headers={**origin, "Idempotency-Key": _IDEMPOTENCY_KEY},
    )).raise_for_status()
    _check_privacy_headers(response)
    confirmation = response.json()
    fragment = urlsplit(confirmation["tracking_link"]).fragment
    return confirmation["order_id"], fragment.removeprefix("credential=")


@pytest.mark.asyncio
async def test_mismatch_is_rejected_before_loading_receipt() -> None:
    """FEAT-005/TASK-001/AC-001: don't load snapshots on denied reads."""
    database = AsyncMock(spec=AsyncSession)
    credential = new_secret()
    database.scalar.return_value = tracking_verifier("other", credential)
    with pytest.raises(TrackingUnavailable):
        await require_tracking_binding("target", database, [credential])
    database.scalar.assert_awaited_once()
    database.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_tracking_returns_saved_receipt_and_latest_status(
    app: FastAPI,
) -> None:
    """FEAT-005/TASK-001/AC-001: a matching link reads current details."""
    async with _client(app) as shopper:
        order_id, credential = await _place_order(shopper)
    async with _client(app) as fresh:
        path = f"{_ORDERS}/{order_id}/tracking"
        headers = {_HEADER: credential}
        first = (await fresh.get(path, headers=headers)).raise_for_status()
        _CHECK.assertNotIn("cookie", first.request.headers)
        _CHECK.assertNotIn("set-cookie", first.headers)
        _check_privacy_headers(first)
        expected = {
            "id": order_id,
            "status": "Placed",
            "currency": "USD",
            "placed_at": first.json()["placed_at"],
            "subtotal_minor": 5000,
            "discount_minor": 0,
            "final_total_minor": 5000,
            "fictional_details": _DETAILS,
            "lines": [{
                "product_id": "mouse", "name": "Original Mouse",
                "quantity": 2, "unit_price_minor": 2500,
            }],
        }
        _CHECK.assertEqual(first.json(), expected)

        async with app.state.session_factory.begin() as database:
            await database.execute(
                update(product).where(product.c.id == "mouse")
                .values(name="Repriced Mouse", price_minor=7100,
                        published=False)
            )
            await database.execute(
                update(anonymous_order).where(anonymous_order.c.id == order_id)
                .values(status="Packed")
            )
        latest = (await fresh.get(path, headers=headers)).raise_for_status()
        _CHECK.assertEqual(latest.json(), {**expected, "status": "Packed"})


@pytest.mark.asyncio
async def test_tracking_denials_match_and_legacy_reads_are_gone(
    app: FastAPI, caplog: pytest.LogCaptureFixture,
) -> None:
    """FEAT-005/TASK-001/AC-001: denied and retired reads stay private."""
    caplog.set_level(logging.INFO, logger="uvicorn.error.lapkart")
    async with _client(app) as owner, _client(app) as other:
        order_id, credential = await _place_order(owner)
        other_id, other_credential = await _place_order(other)
        path = f"{_ORDERS}/{order_id}/tracking"
        missing = await owner.get(path)
        _CHECK.assertIn("cookie", missing.request.headers)
        denied = [
            missing,
            await other.get(path, headers={_HEADER: "invalid"}),
            await owner.get(path, headers={_HEADER: new_secret()}),
            await other.get(path, headers={_HEADER: other_credential}),
            await owner.get(
                f"{_ORDERS}/{other_id}/tracking", headers={_HEADER: credential},
            ),
            await owner.get(
                f"{_ORDERS}/unknown/tracking", headers={_HEADER: credential},
            ),
            await owner.get(path, params={"credential": credential}),
            await owner.get(path, headers=[
                (_HEADER, credential), (_HEADER, other_credential),
            ]),
        ]
        for response in denied:
            _CHECK.assertEqual(response.status_code, 404)
            _check_privacy_headers(response)
            _CHECK.assertEqual(response.json(), {
                "code": "tracking_unavailable",
                "message": "A valid tracking link is required.",
                "correlation_id": response.headers["x-correlation-id"],
            })
        for retired_path in (_ORDERS, f"{_ORDERS}/{order_id}"):
            retired = await owner.get(
                retired_path, headers={_HEADER: credential},
            )
            _CHECK.assertEqual(retired.status_code, 404)
            _CHECK.assertEqual(retired.json()["code"], "not_found")

        _CHECK.assertIn("/orders/{id}/tracking", caplog.text)
        for sensitive in (
            order_id, other_id, credential, other_credential,
            owner.cookies[CART_COOKIE], other.cookies[CART_COOKIE],
            _IDEMPOTENCY_KEY, *_DETAILS.values(),
        ):
            _CHECK.assertNotIn(sensitive, caplog.text)
