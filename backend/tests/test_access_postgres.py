"""Verify access retirement against migrated databases."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from unittest import TestCase
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy.engine import URL, Connection
from sqlalchemy.schema import CreateSchema, DropSchema

from api.config import BACKEND_ROOT, Settings
from api.db import build_engine
from api.main import create_app

_POSTGRES_URL = os.environ.get("ACCESS_TEST_POSTGRES_URL", "").strip()
_BACKENDS = ("sqlite", "postgresql") if _POSTGRES_URL else ("sqlite",)


def _upgrade(connection: Connection) -> None:
    config = Config(toml_file=BACKEND_ROOT / "pyproject.toml")
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


@asynccontextmanager
async def _migrated_runtime(
    backend: str, tmp_path: Path,
) -> AsyncIterator[Settings]:
    if backend == "sqlite":
        sqlite_url = URL.create(
            "sqlite+aiosqlite", database=str(tmp_path / "access.db")
        )
        runtime = Settings(
            database_url=SecretStr(sqlite_url.render_as_string()),
            database_mode="local",
        )
        await _migrate(runtime)
        yield runtime
        return
    runtime = Settings(
        database_url=SecretStr(_POSTGRES_URL), database_mode="managed"
    )
    schema = f"access_test_{uuid4().hex}"
    database_url = runtime.database_dsn()
    options = database_url.query.get("options", "")
    scoped_url = database_url.update_query_dict(
        {"options": f"{options} -csearch_path={schema}".strip()}
    )
    scoped = Settings(
        database_url=SecretStr(
            scoped_url.render_as_string(hide_password=False)
        ),
        database_mode="managed",
    )
    admin_engine = build_engine(runtime)
    try:
        async with admin_engine.begin() as connection:
            await connection.execute(CreateSchema(schema))
        try:
            await _migrate(scoped)
            yield scoped
        finally:
            async with admin_engine.begin() as connection:
                await connection.execute(DropSchema(schema, cascade=True))
    finally:
        await admin_engine.dispose()


async def _migrate(runtime: Settings) -> None:
    engine = build_engine(runtime)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(_upgrade)
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("backend", _BACKENDS)
async def test_migrated_runtime_starts_without_access(
    backend: str, tmp_path: Path,
) -> None:
    """FEAT-001 TASK-002 AC-002: old tables do not enable sign-in."""
    async with _migrated_runtime(backend, tmp_path) as runtime:
        app = create_app(runtime)
        async with app.router.lifespan_context(app), AsyncClient(
            transport=ASGITransport(app=app), base_url="https://pilot.test"
        ) as client:
            health = await client.get("/api/health")
            session = await client.get("/api/v1/access/session")

    check = TestCase()
    check.assertEqual(health.json(), {"status": "ok"})
    check.assertEqual(health.status_code, 200)
    check.assertEqual(session.status_code, 404)
    check.assertNotIn("set-cookie", session.headers)
