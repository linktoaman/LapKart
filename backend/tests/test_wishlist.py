"""Guard wishlist surfaces in the Must-only pilot baseline."""

from unittest import TestCase

import pytest
from httpx import ASGITransport, AsyncClient

from api.config import Settings
from api.db import Base
from api.main import create_app

WISHLIST_PATH = "/api/v1/wishlist"
ITEM_PATH = f"{WISHLIST_PATH}/items/pilot-laptop"


@pytest.mark.asyncio
async def test_wishlist_api_is_not_exposed() -> None:
    """FEAT-007 TASK-001 AC-001: Wishlist operations are not routed."""
    check = TestCase()
    app = create_app(Settings(api_docs_enabled=True))
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://testserver"
    ) as client:
        schema = await client.get("/api/openapi.json")
        schema.raise_for_status()
        paths = schema.json()["paths"]
        check.assertIn("/api/v1/cart", paths)
        check.assertEqual(
            [path for path in paths if path.startswith(WISHLIST_PATH)], []
        )

        for method, path in (
            ("GET", WISHLIST_PATH),
            ("PUT", ITEM_PATH),
            ("DELETE", ITEM_PATH),
            ("POST", f"{ITEM_PATH}/move-to-cart"),
        ):
            with check.subTest(method=method, path=path):
                response = await client.request(method, path)
                check.assertEqual(response.status_code, 404, response.text)
                check.assertNotIn("set-cookie", response.headers)


def test_wishlist_persistence_is_not_registered() -> None:
    """FEAT-007 TASK-001 AC-001: No wishlist models are registered."""
    check = TestCase()
    tables = Base.metadata.tables
    check.assertIn("anonymous_cart", tables)
    check.assertEqual([name for name in tables if "wishlist" in name], [])
