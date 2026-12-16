"""Verify the API no longer serves the pilot access surface."""

from pathlib import Path
from unittest import TestCase

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from api.config import Settings
from api.main import create_app


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path"),
    (
        ("POST", "/shopper/link"),
        ("GET", "/shopper/link"),
        ("POST", "/shopper/redeem"),
        ("GET", "/admin/sign-in"),
        ("GET", "/admin/callback"),
        ("POST", "/sign-out"),
        ("GET", "/session"),
    ),
)
async def test_access_route_is_unregistered(method: str, path: str) -> None:
    """FEAT-001 TASK-002 AC-002: former access methods return 404."""
    app = create_app(Settings(database_mode="local"))
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="https://pilot.test"
    ) as client:
        response = await client.request(method, f"/api/v1/access{path}")

    check = TestCase()
    check.assertEqual(response.status_code, 404)
    check.assertEqual(response.json()["code"], "not_found")
    check.assertNotIn("set-cookie", response.headers)
    check.assertNotIn("location", response.headers)


@pytest.mark.asyncio
async def test_startup_ignores_old_access_configuration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FEAT-001 TASK-002 AC-002: startup needs no access configuration."""
    database = tmp_path / "unopened.db"
    monkeypatch.setenv("ACCESS_PUBLIC_ORIGIN", "not-an-origin")
    monkeypatch.setenv("ACCESS_DELIVERY_KEY", "not-a-key")
    app = create_app(Settings(
        database_mode="local",
        database_url=SecretStr(f"sqlite+aiosqlite:///{database}"),
    ))
    async with app.router.lifespan_context(app), AsyncClient(
        transport=ASGITransport(app=app), base_url="https://pilot.test"
    ) as client:
        response = await client.get("/api/health")

    check = TestCase()
    check.assertEqual(response.status_code, 200)
    check.assertEqual(response.json(), {"status": "ok"})
    check.assertFalse(hasattr(app.state, "access_providers"))
    check.assertFalse(database.exists())
