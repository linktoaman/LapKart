"""Exercise backend configuration, transactions, and safe responses."""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import text
from starlette.requests import Request
from starlette.responses import StreamingResponse

from api.config import Settings
from api.db import unit_of_work
from api.errors import ApiError
from api.main import create_app


class TestDatabaseSettings(TestCase):
    """Check that database selection follows the runtime mode."""

    def test_local_blank_url_uses_sqlite(self) -> None:
        """Keep the local fallback when no external URL is supplied."""
        with patch.dict("os.environ", {"DATABASE_URL": " "}, clear=True):
            url = Settings().database_dsn()
        self.assertEqual(url.drivername, "sqlite+aiosqlite")
        self.assertTrue(url.database.endswith("lapkart.db"))

    def test_managed_rejects_missing_or_unsuitable_url(self) -> None:
        """Reject configurations that cannot select PostgreSQL."""
        for raw_url in ("", "invalid", "sqlite://", "postgresql://"):
            with (
                self.subTest(url=raw_url),
                patch.dict(
                    "os.environ",
                    {"DATABASE_MODE": "managed", "DATABASE_URL": raw_url},
                    clear=True,
                ),
                self.assertRaisesRegex(ValueError, "DATABASE_URL"),
            ):
                Settings().database_dsn()

    def test_managed_accepts_postgres(self) -> None:
        """Normalize the configured PostgreSQL URL without connecting."""
        settings = Settings(
            database_mode="managed",
            database_url=SecretStr("postgres://db.example/lapkart"),
        )
        url = settings.database_dsn()
        self.assertEqual(url.drivername, "postgresql+psycopg")
        self.assertEqual(url.database, "lapkart")


class TestScaffold(IsolatedAsyncioTestCase):
    """Exercise shared backend behavior through the app and its lifespan."""

    async def asyncSetUp(self) -> None:
        """Start a fresh application with an in-memory SQLite engine."""
        settings = Settings(
            database_mode="local",
            database_url=SecretStr("sqlite://"),
            api_docs_enabled=False,
        )
        self.app = create_app(settings)
        await self.enterAsyncContext(
            self.app.router.lifespan_context(self.app)
        )
        self.client = await self.enterAsyncContext(
            AsyncClient(
                transport=ASGITransport(app=self.app),
                base_url="http://testserver",
            )
        )

    async def test_unit_of_work_rolls_back(self) -> None:
        """Commit a completed write and roll back a failed unit of work."""
        transaction = asynccontextmanager(unit_of_work)
        request = Request({"type": "http", "app": self.app})
        async with transaction(request) as session:
            await session.execute(text("CREATE TABLE example (value INT)"))
            await session.execute(text("INSERT INTO example VALUES (1)"))
        with self.assertRaisesRegex(ValueError, "abort"):
            async with transaction(request) as session:
                await session.execute(text("INSERT INTO example VALUES (2)"))
                raise ValueError("abort")
        async with transaction(request) as session:
            result = await session.scalars(text("SELECT value FROM example"))
            self.assertEqual(result.all(), [1])

    async def test_safe_error_responses(self) -> None:
        """Return safe, correlated error envelopes for 409, 422, and 500."""

        async def sample(value: int) -> None:
            if value == 0:
                raise ApiError(409, fields={"value": "unavailable"})
            raise ValueError("private failure detail")

        self.app.add_api_route("/sample/{value}", sample)
        for value, status, code in (
            ("0", 409, "conflict"),
            ("invalid", 422, "invalid_values"),
            ("1", 500, "internal_error"),
        ):
            with self.subTest(status=status):
                response = await self.client.get(f"/sample/{value}")
                payload = response.json()
                self.assertEqual(response.status_code, status)
                self.assertEqual(payload["code"], code)
                self.assertEqual(
                    payload["correlation_id"],
                    response.headers["X-Correlation-ID"],
                )
                self.assertNotIn("private failure detail", response.text)

    async def test_interrupted_response_preserves_status_class(self) -> None:
        """Log interruption separately from the client-visible status."""

        async def stream() -> AsyncIterator[bytes]:
            yield b"partial"
            raise ValueError("private failure detail")

        async def sample() -> StreamingResponse:
            return StreamingResponse(stream())

        self.app.add_api_route("/stream/{identifier}", sample)
        logger = "uvicorn.error.lapkart"
        with (
            self.assertLogs(logger, level="INFO") as logs,
            self.assertRaisesRegex(RuntimeError, "Response interrupted"),
        ):
            await self.client.get("/stream/123?secret=private")

        record = json.loads(logs.records[0].getMessage())
        self.assertEqual(record["route"], "/stream/{identifier}")
        self.assertEqual(record["result_class"], "2xx")
        self.assertEqual(record["outcome"], "interrupted")
        self.assertNotIn("private", logs.output[0])
