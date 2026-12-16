"""Seed catalog data and adjust progress for anonymous browser orders."""

import asyncio
import json
from sys import argv

from sqlalchemy import delete, insert, select, update

from api.cart.models import anonymous_cart, anonymous_cart_item
from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine
from api.orders.models import anonymous_order, anonymous_order_line


async def apply_fixture(action, payload):
    """Apply one fixture action without handling any tracking credentials."""
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                for entry in payload:
                    fields = {
                        key: value for key, value in entry.items()
                        if key not in ('images', 'specs')
                    }
                    await database.execute(insert(product).values(
                        **product_values(**fields, **entry['specs']),
                    ))
            elif action == 'status':
                result = await database.execute(update(anonymous_order).where(
                    anonymous_order.c.id == payload['order_id'],
                    anonymous_order.c.status == payload['expected_status'],
                ).values(status=payload['status']))
                if result.rowcount != 1:
                    raise RuntimeError('Unexpected starting order status.')
            elif action == 'product':
                product_id = payload.pop('product_id')
                result = await database.execute(update(product).where(
                    product.c.id == product_id,
                    product.c.version == payload['version'] - 1,
                ).values(**payload))
                if result.rowcount != 1:
                    raise RuntimeError('Unexpected starting product version.')
            elif action == 'cleanup':
                placed_ids = select(anonymous_order_line.c.order_id).where(
                    anonymous_order_line.c.product_id.in_(payload),
                )
                carts = (await database.scalars(select(
                    anonymous_order.c.cart_id,
                ).where(anonymous_order.c.id.in_(placed_ids)))).all()
                open_carts = select(anonymous_cart_item.c.cart_id).where(
                    anonymous_cart_item.c.product_id.in_(payload),
                )
                await database.execute(delete(anonymous_order).where(
                    anonymous_order.c.id.in_(placed_ids),
                ))
                await database.execute(delete(anonymous_cart).where(
                    anonymous_cart.c.id.in_(carts)
                    | anonymous_cart.c.id.in_(open_carts),
                ))
                await database.execute(delete(product).where(
                    product.c.id.in_(payload),
                ))
            else:
                raise ValueError('Unknown order tracking fixture action.')
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(apply_fixture(argv[1], json.loads(argv[2])))
