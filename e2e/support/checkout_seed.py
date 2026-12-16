import asyncio
import json
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, select, update

from api.access.models import invite
from api.cart.models import cart, cart_item
from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine
from api.orders.models import order_line, shopper_order


async def checkout_fixture(action, fac_id, *arguments):
    path = Path(__file__).resolve().parents[1] / 'fixtures/feat-004-cart-checkout.seed.json'
    seed = json.loads(path.read_text(encoding='utf-8'))
    records = seed['scenarios'][fac_id]

    def record(group, key):
        if key not in records:
            raise ValueError(f'Unknown checkout record {key} for {fac_id}')
        return seed[group][key]

    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                carts = [record('carts', key) for key in arguments]
                for shopper in {entry['shopper_id'] for entry in carts}:
                    await database.execute(insert(invite).values(**record('invites', shopper)))
                for key in records:
                    if key in seed['products']:
                        entry = record('products', key)
                        columns = {name: value for name, value in entry.items() if name not in ('images', 'specs')}
                        await database.execute(insert(product).values(**product_values(**columns, **entry['specs'])))
                for entry in carts:
                    fields = {name: value for name, value in entry.items() if name != 'items'}
                    await database.execute(insert(cart).values(**fields))
                    for line in entry['items']:
                        await database.execute(insert(cart_item).values(shopper_id=entry['shopper_id'], **line))
            elif action == 'cleanup':
                await database.execute(delete(invite).where(invite.c.shopper_id.in_(tuple(seed['invites']))))
                await database.execute(delete(product).where(product.c.id.in_(tuple(seed['products']))))
            elif action == 'update':
                change = dict(record('product_updates', arguments[0]))
                product_id = change.pop('product_id')
                result = await database.execute(update(product).where(product.c.id == product_id).values(**change))
                if result.rowcount != 1:
                    raise RuntimeError(f'Expected one checkout product for {product_id}')
            elif action == 'snapshot':
                products = (await database.execute(select(product.c.id, product.c.stock).where(
                    product.c.id.in_(tuple(key for key in records if key in seed['products'])),
                ))).all()
                orders = (await database.execute(select(shopper_order.c.id, shopper_order.c.status).where(
                    shopper_order.c.shopper_id.in_(tuple(key for key in records if key in seed['invites'])),
                ))).mappings()
                orders = [dict(order) for order in orders]
                lines = (await database.execute(select(order_line.c.order_id, order_line.c.product_id, order_line.c.quantity)
                    .where(order_line.c.order_id.in_([order['id'] for order in orders])))).mappings()
                print(json.dumps({'stock': dict(products), 'orders': orders, 'lines': [dict(line) for line in lines]}))
            else:
                raise ValueError(f'Unknown checkout fixture action {action}')
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(checkout_fixture(*argv[1:]))
