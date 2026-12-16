"""Run Alembic against the application's configured database."""

import asyncio

from alembic import context
from sqlalchemy.engine import Connection

from api.access.models import invite
from api.admin.audit import admin_audit
from api.cart.models import cart
from api.catalog.models import product
from api.config import Settings
from api.db import build_engine
from api.orders.models import shopper_order

target_metadata = list(dict.fromkeys((
    invite.metadata, admin_audit.metadata, product.metadata, cart.metadata,
    shopper_order.metadata,
)))


def _migrate(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        render_as_batch=connection.dialect.name == "sqlite",
    )
    with context.begin_transaction():
        context.run_migrations()


async def _migrate_online() -> None:
    engine = build_engine(Settings())
    try:
        async with engine.connect() as connection:
            await connection.run_sync(_migrate)
    finally:
        await engine.dispose()


if context.is_offline_mode():
    url = Settings().database_dsn()
    context.configure(
        dialect_name=url.get_backend_name(),
        target_metadata=target_metadata,
        literal_binds=True,
    )
    with context.begin_transaction():
        context.run_migrations()
elif (connection := context.config.attributes.get("connection")) is not None:
    _migrate(connection)
else:
    asyncio.run(_migrate_online())
