"""Seed public retailer scenarios and return separate shopper tracking links."""

import asyncio
import json
from base64 import b64decode
from datetime import datetime
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from starlette.requests import Request

from api.admin.audit import admin_audit
from api.cart.credential import create_cart
from api.cart.models import anonymous_cart
from api.catalog.models import image, normalize_search, product, product_values
from api.compatibility.rules import Check, Rule
from api.config import Settings
from api.db import build_engine
from api.media.service import MediaSettings
from api.opaque import new_secret
from api.orders.models import anonymous_order, anonymous_order_line
from api.orders.tracking_credential import tracking_verifier
from comparison_seed import approved_comparison_rules


SEED = json.loads((Path(__file__).resolve().parents[1] / 'fixtures' /
                   'feat-006-admin-operations.seed.json').read_text(encoding='utf-8'))
UPLOAD_POLICY = next(SEED['upload_policies'][key] for key in SEED['scenarios']['FAC-001']
                     if key in SEED['upload_policies'])


async def approved_rules(request: Request):
    records = SEED['scenarios']['FAC-001']
    if not any(request.path_params.get('id') == key and SEED['products'][key]['type'] == 'laptop'
               for key in records if key in SEED['products']):
        return await approved_comparison_rules(request)
    return {
        normalize_search(rule['category']): Rule(
            version=rule['version'], reason=rule['reason'],
            checks=tuple(Check[check] for check in rule['checks']),
        )
        for rule in (SEED['compatibility_rules'][key] for key in records
                     if key in SEED['compatibility_rules'])
    }


def event(order_id, value, action):
    return dict(
        id=value['id'], operation_kind='anonymous',
        occurred_at=datetime.fromisoformat(value['occurred_at']),
        resource_type='order', resource_id=order_id, action=action,
        before_data={'status': value['old_status']}, after_data={'status': value['new_status']},
        reason=value.get('reason'),
    )


async def change_fixture(action, fac_id, *created_order_ids):
    """Insert or remove the synthetic records for one retailer scenario."""
    keys = SEED['scenarios'][fac_id]

    def records(group):
        return [SEED[group][key] for key in keys if key in SEED[group]]

    products = records('products')
    orders = [] if fac_id == 'FAC-002' else records('orders')
    order_ids = [entry['id'] for entry in orders] + list(created_order_ids)
    tracking_links = {}
    engine = build_engine(Settings())
    sessions = async_sessionmaker(engine)
    try:
        async with sessions.begin() as database:
            if action == 'cleanup':
                product_ids = [entry['id'] for entry in products]
                created_names = [entry['name'] for entry in records('product_creates')]
                if created_names:
                    product_ids.extend((await database.execute(select(product.c.id).where(
                        product.c.name.in_(created_names),
                    ))).scalars())
                await database.execute(delete(admin_audit).where(
                    ((admin_audit.c.resource_type == 'product') & admin_audit.c.resource_id.in_(product_ids))
                    | ((admin_audit.c.resource_type == 'order') & admin_audit.c.resource_id.in_(
                        order_ids)),
                ))
                order_filter = anonymous_order.c.id.in_(order_ids)
                cart_ids = (await database.execute(
                    select(anonymous_order.c.cart_id).where(order_filter),
                )).scalars().all()
                await database.execute(delete(anonymous_order).where(order_filter))
                await database.execute(delete(anonymous_cart).where(
                    anonymous_cart.c.id.in_(cart_ids),
                ))
                await database.execute(delete(product).where(product.c.id.in_(product_ids)))
                return
            if action != 'seed':
                raise ValueError(f'Unknown admin fixture action: {action}')
            for entry in products:
                fields = {key: value for key, value in entry.items() if key not in ('specs', 'images')}
                await database.execute(insert(product).values(**product_values(**fields, **entry['specs'])))
            for entry in records('private_images'):
                asset = next(asset for asset in records('image_assets') if entry['id'] in asset['private_image_ids'])
                media_path = MediaSettings().local_root / entry['storage_key']
                media_path.parent.mkdir(parents=True, exist_ok=True)
                media_path.write_bytes(b64decode(asset['bytes_base64']))
                await database.execute(insert(image).values(**entry))
            for entry in orders:
                order_id = entry['id']
                cart_id, _ = await create_cart(database)
                credential = new_secret()
                placed_at = datetime.fromisoformat(entry['placed_at'])
                values = {key: entry[key] for key in (
                    'id', 'status', 'fictional_details', 'currency',
                    'subtotal_minor', 'discount_minor',
                )}
                await database.execute(insert(anonymous_order).values(
                    **values, cart_id=cart_id, placed_at=placed_at,
                    total_minor=entry['final_total_minor'],
                    tracking_verifier=tracking_verifier(order_id, credential),
                ))
                await database.execute(insert(anonymous_order_line), [
                    dict(line, order_id=order_id) for line in entry['lines']
                ])
                tracking_links[order_id] = (
                    f'/orders/{order_id}#credential={credential}'
                )
                for change in entry['correction_history']:
                    await database.execute(insert(admin_audit).values(
                        **event(order_id, change, 'correction'),
                    ))
            for change in records('status_advances'):
                await database.execute(insert(admin_audit).values(**event(change['order_id'], change, 'advance')))
    finally:
        await engine.dispose()
    return tracking_links


if __name__ == '__main__':
    links = asyncio.run(change_fixture(*argv[1:]))
    if links is not None:
        print(json.dumps(links))
