"""Inject commerce actors only into in-process HTTP tests."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from contextvars import ContextVar

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from starlette.types import Receive, Scope, Send

from api.access.guards import Identity, optional_identity

_actor: ContextVar[Identity | None] = ContextVar("test_actor", default=None)


async def _fixture_actor() -> Identity | None:
    return _actor.get()


@asynccontextmanager
async def fixture_client(
    app: FastAPI, actor: Identity | None = None,
) -> AsyncIterator[AsyncClient]:
    """Bind an actor to a client without adding credentials or routes."""
    previous = app.dependency_overrides.get(optional_identity)
    app.dependency_overrides[optional_identity] = _fixture_actor

    async def dispatch(scope: Scope, receive: Receive, send: Send) -> None:
        token = _actor.set(actor)
        try:
            await app(scope, receive, send)
        finally:
            _actor.reset(token)

    try:
        async with AsyncClient(
            transport=ASGITransport(app=dispatch),
            base_url="https://testserver",
        ) as client:
            yield client
    finally:
        if previous is None:
            app.dependency_overrides.pop(optional_identity, None)
        else:
            app.dependency_overrides[optional_identity] = previous
