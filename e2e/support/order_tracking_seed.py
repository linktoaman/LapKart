import asyncio
import json
from datetime import datetime
from sys import argv

from sqlalchemy import delete, insert, update

from api.access.models import invite
from api.cart.models import cart, cart_item
from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine
from api.orders.models import order_line, shopper_order


async def apply_fixture(action, payload):
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                await database.execute(insert(invite), payload['invites'])
                for entry in payload['products']:
                    fields = {key: value for key, value in entry.items() if key not in ('images', 'specs')}
                    await database.execute(insert(product).values(**product_values(**fields, **entry['specs'])))
                for entry in payload['carts']:
                    fields = {key: value for key, value in entry.items() if key != 'items'}
                    await database.execute(insert(cart).values(**fields))
                    await database.execute(insert(cart_item), [
                        {'shopper_id': entry['shopper_id'], **line} for line in entry['items']
                    ])
            elif action == 'order':
                lines = payload.pop('lines')
                payload['total_minor'] = payload.pop('final_total_minor')
                payload['placed_at'] = datetime.fromisoformat(payload['placed_at'])
                await database.execute(insert(shopper_order).values(**payload))
                await database.execute(insert(order_line), [
                    {'order_id': payload['id'], **line} for line in lines
                ])
            elif action == 'status':
                result = await database.execute(update(shopper_order).where(
                    shopper_order.c.id == payload['order_id'],
                    shopper_order.c.status == payload['expected_status'],
                ).values(status=payload['status']))
                if result.rowcount != 1:
                    raise RuntimeError(f'Order {payload["order_id"]} did not have the expected starting status')
            elif action == 'product':
                product_id = payload.pop('product_id')
                result = await database.execute(update(product).where(
                    product.c.id == product_id,
                    product.c.version == payload['version'] - 1,
                ).values(**payload))
                if result.rowcount != 1:
                    raise RuntimeError(f'Product {product_id} did not have the expected starting version')
            elif action == 'cleanup':
                await database.execute(delete(invite).where(invite.c.shopper_id.in_(payload['shoppers'])))
                await database.execute(delete(product).where(product.c.id.in_(payload['products'])))
            else:
                raise ValueError(f'Unknown order tracking fixture action {action}')
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(apply_fixture(argv[1], json.loads(argv[2])))
