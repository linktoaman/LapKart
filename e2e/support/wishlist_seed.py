import asyncio
import json
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, update

from api.access.models import invite
from api.cart.models import cart, cart_item
from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine


async def wishlist_fixture(action, fac_id):
    path = Path(__file__).resolve().parents[1] / 'fixtures/feat-007-wishlist.seed.json'
    seed = json.loads(path.read_text(encoding='utf-8'))
    keys = seed['scenarios'][fac_id]
    invites = [seed['invites'][key] for key in keys if key in seed['invites']]
    products = [seed['products'][key] for key in keys if key in seed['products']]
    saved = {
        line['product_id'] for key in keys if key in seed['wishlists']
        for line in seed['wishlists'][key]['items']
    }
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                await database.execute(insert(invite), invites)
                for entry in products:
                    fields = {key: value for key, value in entry.items() if key not in ('images', 'specs')}
                    if entry['id'] in saved:
                        fields.update(stock=max(1, entry['stock']), published=True)
                    await database.execute(insert(product).values(**product_values(**fields, **entry['specs'])))
            elif action == 'cart':
                for key in keys:
                    if key not in seed['carts']:
                        continue
                    entry = seed['carts'][key]
                    fields = {key: value for key, value in entry.items() if key != 'items'}
                    await database.execute(insert(cart).values(**fields))
                    for line in entry['items']:
                        await database.execute(insert(cart_item).values(shopper_id=entry['shopper_id'], **line))
            elif action == 'availability':
                for entry in products:
                    await database.execute(update(product).where(product.c.id == entry['id']).values(
                        stock=entry['stock'], published=entry['published'],
                    ))
            elif action == 'cleanup':
                await database.execute(delete(invite).where(invite.c.shopper_id.in_(
                    [entry['shopper_id'] for entry in invites],
                )))
                await database.execute(delete(product).where(product.c.id.in_(
                    [entry['id'] for entry in products],
                )))
            else:
                raise ValueError(f'Unknown wishlist fixture action {action}')
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(wishlist_fixture(*argv[1:]))
