"""Verify the process health contract through the ASGI application."""

import pytest
from httpx import ASGITransport, AsyncClient

from api.main import app


@pytest.mark.asyncio
async def test_health_returns_only_status_ok() -> None:
    # c98c70bd59354fe5ae3aba450aac9f46 TASK-001 AC-001: Exact health JSON.
    # c98c70bd59354fe5ae3aba450aac9f46 TASK-003 AC-003: Status and JSON.
    """Verify the liveness status code and exact JSON response."""
    transport = ASGITransport(app=app)
    async with AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get("/api/health")

    if response.status_code != 200:
        pytest.fail(f"Expected status 200, got {response.status_code}.")
    media_type = response.headers["content-type"].split(";", 1)[0]
    if media_type != "application/json":
        pytest.fail(f"Expected application/json, got {media_type!r}.")
    payload = response.json()
    if payload != {"status": "ok"}:
        pytest.fail(f"Unexpected health payload: {payload!r}.")
