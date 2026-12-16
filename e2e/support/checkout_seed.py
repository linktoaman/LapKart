"""Seed synthetic products and inspect placements made by browser carts."""

import asyncio
import json
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, select, update

from api.cart.models import anonymous_cart, anonymous_cart_item
from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine
from api.orders.models import anonymous_order as orders
from api.orders.models import anonymous_order_line as lines


async def checkout_fixture(action, fac_id, *arguments):
    """Maintain the scenario's catalog and read public placement metadata."""
    fixtures = Path(__file__).resolve().parents[1] / 'fixtures'
    path = fixtures / 'feat-004-cart-checkout.seed.json'
    seed = json.loads(path.read_text(encoding='utf-8'))
    records = seed['scenarios'][fac_id]
    product_ids = tuple(key for key in records if key in seed['products'])
    scenario_orders = select(lines.c.order_id).where(
        lines.c.product_id.in_(product_ids),
    )

    def record(group, key):
        if key not in records:
            raise ValueError(f'Unknown checkout record {key} for {fac_id}')
        return seed[group][key]

    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                for key in product_ids:
                    entry = record('products', key)
                    columns = {
                        name: value for name, value in entry.items()
                        if name not in ('images', 'specs')
                    }
                    await database.execute(insert(product).values(
                        **product_values(**columns, **entry['specs']),
                    ))
            elif action == 'cleanup':
                order_carts = (await database.scalars(select(
                    orders.c.cart_id,
                ).where(orders.c.id.in_(scenario_orders)))).all()
                item_carts = select(anonymous_cart_item.c.cart_id).where(
                    anonymous_cart_item.c.product_id.in_(product_ids),
                )
                await database.execute(delete(orders).where(
                    orders.c.id.in_(scenario_orders),
                ))
                await database.execute(delete(anonymous_cart).where(
                    anonymous_cart.c.id.in_(order_carts)
                    | anonymous_cart.c.id.in_(item_carts),
                ))
                await database.execute(delete(product).where(
                    product.c.id.in_(product_ids),
                ))
            elif action == 'update':
                change = dict(record('product_updates', arguments[0]))
                product_id = change.pop('product_id')
                result = await database.execute(update(product).where(
                    product.c.id == product_id,
                ).values(**change))
                if result.rowcount != 1:
                    raise RuntimeError(f'Missing checkout product {product_id}')
            elif action == 'snapshot':
                products = await database.execute(select(
                    product.c.id, product.c.stock,
                ).where(product.c.id.in_(product_ids)))
                placed_orders = await database.execute(select(
                    orders.c.id, orders.c.status,
                ).where(orders.c.id.in_(scenario_orders)))
                purchased_lines = await database.execute(select(
                    lines.c.order_id, lines.c.product_id, lines.c.quantity,
                ).where(lines.c.order_id.in_(scenario_orders)))
                print(json.dumps({
                    'stock': dict(products.all()),
                    'orders': [dict(order) for order in placed_orders.mappings()],
                    'lines': [dict(line) for line in purchased_lines.mappings()],
                }))
            else:
                raise ValueError(f'Unknown checkout fixture action {action}')
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(checkout_fixture(*argv[1:]))
