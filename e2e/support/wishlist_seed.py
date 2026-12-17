"""Seed only catalog records for optional browser-local wishlist scenarios."""

import asyncio
import json
from pathlib import Path
from sys import argv

from sqlalchemy import delete, insert, update

from api.catalog.models import product, product_values
from api.config import Settings
from api.db import build_engine


async def wishlist_fixture(action: str, fac_id: str) -> None:
    """Create, change availability, or remove the scenario's listings."""
    path = (
        Path(__file__).resolve().parents[1]
        / "fixtures/feat-007-wishlist.seed.json"
    )
    seed = json.loads(path.read_text(encoding="utf-8"))
    products = [
        seed["products"][key]
        for key in seed["scenarios"][fac_id]
        if key in seed["products"]
    ]
    engine = build_engine(Settings())
    try:
        async with engine.begin() as database:
            if action == "seed":
                for entry in products:
                    fields = {
                        key: value for key, value in entry.items()
                        if key not in ("images", "specs")
                    }
                    fields.update(stock=max(1, entry["stock"]), published=True)
                    values = product_values(**fields, **entry["specs"])
                    await database.execute(insert(product).values(**values))
            elif action == "availability":
                for entry in products:
                    await database.execute(
                        update(product)
                        .where(product.c.id == entry["id"])
                        .values(stock=entry["stock"], published=entry["published"])
                    )
            elif action == "cleanup":
                await database.execute(
                    delete(product).where(product.c.id.in_(
                        [entry["id"] for entry in products],
                    )),
                )
            else:
                raise ValueError(f"Unknown wishlist fixture action {action}")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(wishlist_fixture(*argv[1:]))
