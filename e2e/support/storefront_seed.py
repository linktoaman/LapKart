import json
from base64 import b64decode
from pathlib import Path

from sqlalchemy import insert

from api.catalog.models import (
    image, offer, offer_product, popular_brand, product, product_values,
)
from api.media.service import MediaSettings


SEED_PATH = (
    Path(__file__).resolve().parents[1]
    / 'fixtures' / 'feat-002-storefront-discovery.seed.json'
)


async def seed_storefront(database):
    seed = json.loads(SEED_PATH.read_text(encoding='utf-8'))
    records = set().union(*seed['scenarios'].values())
    home = seed['home']
    featured = {
        entry['id']: position
        for position, entry in enumerate(home['featured_products'])
    }
    media_root = MediaSettings().local_root
    if media_root is None:
        raise RuntimeError('Configure MEDIA_LOCAL_ROOT for storefront fixtures')
    media_root.mkdir(parents=True, exist_ok=True)

    for record, entry in seed['products'].items():
        if record not in records:
            continue
        columns = {
            name: value for name, value in entry.items()
            if name not in ('specs', 'images')
        }
        await database.execute(insert(product).values(**product_values(
            **columns, **entry['specs'], featured_position=featured.get(record),
        )))
        for position, reference in enumerate(entry['images']):
            image_id = reference['id']
            if image_id not in records:
                continue
            media = seed['media'][image_id]
            storage_key = f'{record}/{image_id}'
            media_path = media_root / storage_key
            media_path.parent.mkdir(parents=True, exist_ok=True)
            media_path.write_bytes(b64decode(media['body_base64'], validate=True))
            await database.execute(insert(image).values(
                product_id=record, id=image_id, alt=reference['alt'],
                storage_key=storage_key, content_type=media['content_type'],
                position=position,
            ))

    for position, brand in enumerate(home['popular_brands']):
        await database.execute(insert(popular_brand).values(
            name=brand['name'], position=position,
        ))

    for position, entry in enumerate(home['offers']):
        if entry['id'] not in records:
            continue
        await database.execute(insert(offer).values(
            id=entry['id'], title=entry['title'], details=entry['details'],
            position=position, published=True,
        ))
        for product_position, target in enumerate(entry['products']):
            if target['id'] in records:
                await database.execute(insert(offer_product).values(
                    offer_id=entry['id'], product_id=target['id'],
                    position=product_position,
                ))
