"""Exercise concurrent redemption against migrated databases."""

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from unittest import TestCase
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.engine import URL, Connection
from sqlalchemy.schema import CreateSchema, DropSchema

from api.access.config import AccessSettings
from api.access.delivery import deliver_next
from api.access.guards import SESSION_COOKIE
from api.access.models import session
from api.access.providers import AccessProviders
from api.access.service import provision_invite
from api.config import BACKEND_ROOT, Settings
from api.db import build_engine
from api.main import create_app

_ORIGIN = "https://pilot.example"
_ACCESS = "/api/v1/access"
_POSTGRES_URL = os.environ.get("ACCESS_TEST_POSTGRES_URL", "").strip()
_BACKENDS = ("sqlite", "postgresql") if _POSTGRES_URL else ("sqlite",)


class _Mailbox:
    url: str | None = None

    async def send_link(self, email: str, url: str) -> None:
        self.url = url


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
async def test_concurrent_redemption_creates_one_session(
    backend: str, tmp_path: Path,
) -> None:
    """Submit the same link concurrently against the migrated schema."""
    async with _migrated_runtime(backend, tmp_path) as runtime:
        await _exercise_redemption(runtime)


async def _exercise_redemption(runtime: Settings) -> None:
    check = TestCase()
    mailbox = _Mailbox()
    key = Fernet.generate_key()
    app = create_app(
        runtime,
        access_settings=AccessSettings(
            public_origin=_ORIGIN, delivery_key=SecretStr(key.decode())
        ),
        access_providers=AccessProviders(link_delivery=mailbox),
    )
    async with app.router.lifespan_context(app):
        sessions = app.state.session_factory
        recipient = "race@example.com"
        async with sessions.begin() as database:
            await provision_invite(database, recipient)
        async with (
            AsyncClient(transport=ASGITransport(app=app), base_url=_ORIGIN)
            as first,
            AsyncClient(transport=ASGITransport(app=app), base_url=_ORIGIN)
            as second,
        ):
            requested = await first.post(
                _ACCESS + "/shopper/link", json={"email": recipient}
            )
            check.assertEqual(requested.status_code, 202)
            check.assertTrue(await deliver_next(sessions, Fernet(key), mailbox))
            delivered_url = mailbox.url
            if delivered_url is None:
                pytest.fail("The delivery worker did not send a link.")
            form = {"credential": urlsplit(delivered_url).fragment}
            headers = {"Origin": _ORIGIN}
            responses = await asyncio.gather(*(
                client.post(
                    _ACCESS + "/shopper/redeem", data=form, headers=headers
                )
                for client in (first, second)
            ))
            check.assertEqual(
                sorted(response.status_code for response in responses),
                [303, 401],
            )
            check.assertEqual(
                sum(SESSION_COOKIE in client.cookies for client in (
                    first, second,
                )),
                1,
            )
        async with sessions() as database:
            session_count = await database.scalar(
                select(func.count()).select_from(session)
            )
            check.assertEqual(session_count, 1)
