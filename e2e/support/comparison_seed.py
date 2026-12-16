import asyncio
import json
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, select, update
from starlette.requests import Request

from api.catalog.models import normalize_search, product, product_values
from api.compatibility.rules import Check, Rule, get_approved_rules
from api.config import Settings
from api.db import build_engine


SEED_PATH = Path(__file__).resolve().parents[1] / 'fixtures' / 'feat-003-comparison-recommendations.seed.json'
SEED = json.loads(SEED_PATH.read_text(encoding='utf-8'))


async def approved_comparison_rules(request: Request):
    records = SEED['scenarios']['FAC-001']
    if request.path_params.get('id') not in {
        record for record in records if SEED['products'].get(record, {}).get('type') == 'laptop'
    }:
        return await get_approved_rules()

    rules = [SEED['compatibility_rules'][record] for record in records if record in SEED['compatibility_rules']]
    return {
        normalize_search(rule['category']): Rule(
            version=rule['version'], reason=rule['reason'],
            checks=tuple(Check[check] for check in rule['checks']),
        )
        for rule in rules
    }


async def change_catalog(action, fac_id, argument=None):
    records = SEED['scenarios'][fac_id]
    products = {record: SEED['products'][record] for record in records if record in SEED['products']}
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == 'seed':
                published = list((await database.execute(
                    select(product.c.id).where(product.c.published.is_(True)),
                )).scalars())
                await database.execute(update(product).where(product.c.id.in_(published)).values(published=False))
                for entry in products.values():
                    columns = {key: value for key, value in entry.items() if key not in ('specs', 'images')}
                    await database.execute(insert(product).values(**product_values(**columns, **entry['specs'])))
            elif action == 'restore':
                await database.execute(delete(product).where(product.c.id.in_(tuple(products))))
                await database.execute(update(product).where(product.c.id.in_(json.loads(argument))).values(published=True))
            elif action == 'publish':
                if argument not in records:
                    raise ValueError(f'Unknown update {argument} for {fac_id}')
                change = SEED['product_updates'][argument]
                result = await database.execute(update(product).where(
                    product.c.id == change['product_id'], product.c.published.is_(True),
                ).values(**product_values(version=change['version'], **change['specs_patch'])))
                if result.rowcount != 1:
                    raise RuntimeError(f'Expected one published product for {argument}')
            else:
                raise ValueError(f'Unknown fixture action {action}')
        if action == 'seed':
            print(json.dumps(published))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(change_catalog(*argv[1:]))
