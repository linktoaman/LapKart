import asyncio
import json
from base64 import b64decode
from datetime import datetime
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, select
from starlette.requests import Request

from api.access.models import invite
from api.admin.audit import admin_audit
from api.catalog.models import image, normalize_search, product, product_values
from api.compatibility.rules import Check, Rule
from api.config import Settings
from api.db import build_engine
from api.media.service import MediaSettings
from api.orders.models import order_line, shopper_order
from comparison_seed import approved_comparison_rules


SEED = json.loads((Path(__file__).resolve().parents[1] / 'fixtures' /
                   'feat-006-admin-operations.seed.json').read_text(encoding='utf-8'))
UPLOAD_POLICY = next(SEED['upload_policies'][key] for key in SEED['scenarios']['FAC-001']
                     if key in SEED['upload_policies'])


async def approved_rules(request: Request):
    records = SEED['scenarios']['FAC-002']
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
        id=value['id'], actor=value['actor'], occurred_at=datetime.fromisoformat(value['occurred_at']),
        resource_type='order', resource_id=order_id, action=action,
        before_data={'status': value['old_status']}, after_data={'status': value['new_status']},
        reason=value.get('reason'),
    )


async def change_fixture(action, fac_id):
    keys = SEED['scenarios'][fac_id]

    def records(group):
        return [SEED[group][key] for key in keys if key in SEED[group]]

    products, orders, invites = records('products'), records('orders'), records('invites')
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'cleanup':
                product_ids = [entry['id'] for entry in products]
                if fac_id == 'FAC-001':
                    product_ids.extend((await database.execute(select(product.c.id).where(
                        product.c.name == 'Cedar Travel Sleeve',
                    ))).scalars())
                await database.execute(delete(admin_audit).where(
                    ((admin_audit.c.resource_type == 'product') & admin_audit.c.resource_id.in_(product_ids))
                    | ((admin_audit.c.resource_type == 'order') & admin_audit.c.resource_id.in_(
                        [entry['id'] for entry in orders])),
                ))
                await database.execute(delete(invite).where(invite.c.shopper_id.in_(
                    [entry['shopper_id'] for entry in invites],
                )))
                await database.execute(delete(product).where(product.c.id.in_(product_ids)))
                return
            if action != 'seed':
                raise ValueError(f'Unknown admin fixture action: {action}')
            await database.execute(insert(invite), invites)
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
                fields = {key: value for key, value in entry.items()
                          if key not in ('lines', 'correction_history', 'status_version', 'final_total_minor')}
                fields.update(total_minor=entry['final_total_minor'], placed_at=datetime.fromisoformat(entry['placed_at']))
                await database.execute(insert(shopper_order).values(**fields))
                await database.execute(insert(order_line), [dict(line, order_id=entry['id']) for line in entry['lines']])
                for change in entry['correction_history']:
                    await database.execute(insert(admin_audit).values(**event(entry['id'], change, 'correction')))
            for change in records('status_advances'):
                await database.execute(insert(admin_audit).values(**event(change['order_id'], change, 'advance')))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(change_fixture(*argv[1:]))
