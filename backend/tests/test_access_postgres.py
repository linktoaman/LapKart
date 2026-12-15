"""Verify migrated PostgreSQL redemption with independent requests."""

import asyncio
import os
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.engine import Connection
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


class _Mailbox:
    url: str | None = None

    async def send_link(self, email: str, url: str) -> None:
        self.url = url


def _upgrade(connection: Connection) -> None:
    config = Config(toml_file=BACKEND_ROOT / "pyproject.toml")
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


@pytest.mark.asyncio
async def test_postgres_concurrent_redeem_creates_one_session() -> None:
    """Submit the same link concurrently against the migrated schema."""
    url = os.environ.get("ACCESS_TEST_POSTGRES_URL")
    if not url:
        pytest.skip("Set ACCESS_TEST_POSTGRES_URL for the PostgreSQL test.")
    runtime = Settings(database_url=SecretStr(url), database_mode="managed")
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
            await _exercise_migrated_schema(scoped)
        finally:
            async with admin_engine.begin() as connection:
                await connection.execute(DropSchema(schema, cascade=True))
    finally:
        await admin_engine.dispose()


async def _exercise_migrated_schema(runtime: Settings) -> None:
    engine = build_engine(runtime)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(_upgrade)
    finally:
        await engine.dispose()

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
            assert requested.status_code == 202
            assert await deliver_next(sessions, Fernet(key), mailbox)
            assert mailbox.url is not None
            form = {"credential": urlsplit(mailbox.url).fragment}
            headers = {"Origin": _ORIGIN}
            responses = await asyncio.gather(*(
                client.post(
                    _ACCESS + "/shopper/redeem", data=form, headers=headers
                )
                for client in (first, second)
            ))
            assert sorted(response.status_code for response in responses) == [
                303, 401,
            ]
            assert sum(SESSION_COOKIE in client.cookies for client in (
                first, second,
            )) == 1
        async with sessions() as database:
            assert await database.scalar(
                select(func.count()).select_from(session)
            ) == 1
