"""Provide the async engine, schema metadata, and unit of work."""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Column, MetaData, event, select, update
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import PoolProxiedConnection

from api.config import Settings


class Base(DeclarativeBase):
    """Share consistent names for model indexes and constraints."""

    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": (
                "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s"
            ),
            "pk": "pk_%(table_name)s",
        }
    )


def _configure_sqlite(
    connection: PoolProxiedConnection, _record: object
) -> None:
    connection.isolation_level = None
    cursor = connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


def _begin_sqlite(connection: Connection) -> None:
    connection.exec_driver_sql("BEGIN")


def build_engine(settings: Settings) -> AsyncEngine:
    """Configure an engine without connecting to the database yet."""
    url = settings.database_dsn()
    engine = create_async_engine(url, pool_pre_ping=True, hide_parameters=True)
    if url.get_backend_name() == "sqlite":
        event.listen(engine.sync_engine, "connect", _configure_sqlite)
        event.listen(engine.sync_engine, "begin", _begin_sqlite)
    return engine


async def lock_revision(
    session: AsyncSession, key: Column, value: str, revision: Column[int],
) -> int | None:
    """Lock and read a revision; SQLite needs a write to take the lock."""
    if session.get_bind().dialect.name == "sqlite":
        statement = (
            update(revision.table).where(key == value)
            .values({revision: revision}).returning(revision)
        )
        return (await session.execute(statement)).scalar_one_or_none()
    statement = select(revision).where(key == value).with_for_update()
    return (await session.execute(statement)).scalar_one_or_none()


async def unit_of_work(request: Request) -> AsyncIterator[AsyncSession]:
    """Commit on success; roll back and close on failure."""
    async with request.app.state.session_factory.begin() as session:
        yield session


UnitOfWork = Annotated[AsyncSession, Depends(unit_of_work, scope="function")]
