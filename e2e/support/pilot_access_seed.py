import json
from datetime import datetime
from pathlib import Path

from sqlalchemy import insert

from api.access.models import invite
from api.catalog.models import product, product_values
from api.orders.models import order_line, shopper_order


SEED_PATH = (
    Path(__file__).resolve().parents[1]
    / 'fixtures' / 'feat-001-pilot-access.seed.json'
)


async def seed_pilot_access(database):
    seed = json.loads(SEED_PATH.read_text(encoding='utf-8'))
    keys = set().union(*seed['scenarios'].values())

    for key, entry in seed['products'].items():
        if key in keys:
            fields = {name: value for name, value in entry.items() if name not in ('specs', 'images')}
            await database.execute(insert(product).values(**product_values(**fields, **entry['specs'])))

    for key, entry in seed['orders'].items():
        if key not in keys:
            continue
        shopper_id = f"fixture-{entry['id']}"
        email = f'{shopper_id}@example.invalid'
        placed_at = datetime.fromisoformat(entry['placed_at'])
        await database.execute(insert(invite).values(
            shopper_id=shopper_id, email=email, email_key=email, revoked_at=int(placed_at.timestamp()),
        ))
        await database.execute(insert(shopper_order).values(
            id=entry['id'], shopper_id=shopper_id, status=entry['status'], placed_at=placed_at,
            currency=entry['currency'], subtotal_minor=entry['subtotal_minor'],
            discount_minor=entry['discount_minor'], total_minor=entry['final_total_minor'],
            fictional_details=entry['fictional_details'],
        ))
        await database.execute(insert(order_line), [dict(line, order_id=entry['id']) for line in entry['lines']])
