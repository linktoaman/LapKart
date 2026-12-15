"""Exercise access and closeout against a migrated database."""

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import asdict
from tempfile import TemporaryDirectory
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
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from api.access.closeout import (
    ExternalStore,
    _seed_synthetic_access,
    _SyntheticControls,
    run_closeout,
)
from api.access.config import AccessSettings
from api.access.delivery import deliver_next
from api.access.guards import SESSION_COOKIE
from api.access.models import (
    federation_flow,
    invite,
    link_delivery_job,
    session,
    shopper_link,
)
from api.access.providers import AccessProviders
from api.access.service import (
    new_secret,
    provision_invite,
    save_federation_flow,
)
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


@asynccontextmanager
async def _migrated_runtime() -> AsyncIterator[Settings]:
    url = os.environ.get("ACCESS_TEST_POSTGRES_URL")
    if not url:
        with TemporaryDirectory(dir=BACKEND_ROOT) as directory:
            runtime = Settings(
                database_url=SecretStr(f"sqlite:///{directory}/access.db"),
                database_mode="local",
            )
            await _migrate(runtime)
            yield runtime
        return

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
async def test_concurrent_redemption_creates_one_session() -> None:
    """Submit the same link concurrently against the migrated schema."""
    async with _migrated_runtime() as runtime:
        await _exercise_redemption(runtime)


async def _exercise_redemption(runtime: Settings) -> None:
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
            if requested.status_code != 202:
                pytest.fail("Expected the link request to be accepted.")
            if not await deliver_next(sessions, Fernet(key), mailbox):
                pytest.fail("Expected a queued delivery job.")
            delivered_url = mailbox.url
            if delivered_url is None:
                pytest.fail("Expected a link in the synthetic mailbox.")
            form = {"credential": urlsplit(delivered_url).fragment}
            headers = {"Origin": _ORIGIN}
            responses = await asyncio.gather(*(
                client.post(
                    _ACCESS + "/shopper/redeem", data=form, headers=headers
                )
                for client in (first, second)
            ))
            statuses = sorted(response.status_code for response in responses)
            if statuses != [303, 401]:
                pytest.fail(f"Unexpected redemption statuses: {statuses}.")
            cookie_count = sum(
                SESSION_COOKIE in client.cookies for client in (first, second)
            )
            if cookie_count != 1:
                pytest.fail("Expected exactly one client to receive a cookie.")
        async with sessions() as database:
            count = await database.scalar(
                select(func.count()).select_from(session)
            )
            if count != 1:
                pytest.fail("Expected exactly one committed session.")


@pytest.mark.asyncio
async def test_closeout_purges_committed_migrated_access_records() -> None:
    """Task TASK-003, AC-005, run fde170a01c1c40b1b40bfb368adfda85.

    Verify committed purge and fixed evidence on a migrated database.
    """
    async with _migrated_runtime() as runtime:
        engine = build_engine(runtime)
        try:
            sessions = async_sessionmaker(engine)
            async with sessions.begin() as database:
                shopper_id, session_secret, link_secret = (
                    await _seed_synthetic_access(
                        database, "closeout-fixture@example.test",
                    )
                )
                await save_federation_flow(
                    database, new_secret(), new_secret(), 900,
                )
            controls = _SyntheticControls(session_secret, link_secret)
            controls.stores[ExternalStore.EVALUATION] = shopper_id
            evidence = await run_closeout(
                sessions, controls, evaluation_signed_off=True,
            )
            async with sessions.begin() as database:
                for table in (
                    invite, session, shopper_link, link_delivery_job,
                    federation_flow,
                ):
                    if await database.scalar(select(1).select_from(table)):
                        pytest.fail("Expected the access tables to be empty.")
        finally:
            await engine.dispose()

    if asdict(evidence) != {
        "checks_passed": (
            "access_isolated", "closure_marker", "primary_store",
            "email_provider", "logs_and_traces", "exports", "evaluation",
            "restricted_audit", "backups",
        ),
        "backup_status": "restricted_pending_expiry",
        "restored_copy_verified": False,
    }:
        pytest.fail("Expected only the fixed closeout evidence fields.")
