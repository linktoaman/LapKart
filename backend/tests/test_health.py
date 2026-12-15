"""Verify the process health contract through the ASGI application."""

from unittest import IsolatedAsyncioTestCase

from httpx import ASGITransport, AsyncClient

from api.main import app


class TestHealth(IsolatedAsyncioTestCase):
    """Verify the public liveness response."""

    async def test_health_returns_only_status_ok(self) -> None:
        # c98c70bd59354fe5ae3aba450aac9f46 TASK-001 AC-001: Exact health JSON.
        """Check TASK-001 AC-001's exact liveness JSON."""
        transport = ASGITransport(app=app)
        async with AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            response = await client.get("/api/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})
