"""Verify that publication and filter rules agree across shopper reads."""

from base64 import b64decode
from collections.abc import AsyncIterator
from pathlib import Path
from unittest import TestCase

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import insert, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.guards import SESSION_COOKIE
from api.access.service import Identity, create_session, provision_invite
from api.catalog.models import (
    image,
    offer,
    offer_product,
    popular_brand,
    product,
    product_values,
)
from api.catalog.service import get_product
from api.config import Settings
from api.db import Base
from api.main import create_app
from api.media.service import LocalMediaStorage

_CATALOG = "/api/v1/products"
Storefront = tuple[AsyncClient, async_sessionmaker[AsyncSession]]
_IMAGE = b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8A"
    "AwMCAO+aGJ0AAAAASUVORK5CYII="
)
_MATCH = {
    "id": "match-a",
    "type": "laptop",
    "brand": "  Straße  ",
    "model": " Atlas Pro ",
    "name": "Pilot laptop",
    "category": "Business",
    "processor": "Core Pilot",
    "price_minor": 500,
    "currency": "USD",
    "ram_gb": 16,
    "storage_gb": 512,
    "capabilities": [],
    "published": True,
    "featured_position": 2,
}


@pytest_asyncio.fixture
async def storefront(tmp_path: Path) -> AsyncIterator[Storefront]:
    """Create current, unlisted, and nonmatching catalog records."""
    (tmp_path / "private-image.png").write_bytes(_IMAGE)
    app = create_app(
        Settings(database_mode="local", database_url=SecretStr("sqlite://")),
        media_storage=LocalMediaStorage(tmp_path),
    )
    async with app.router.lifespan_context(app):
        session_factory = app.state.session_factory
        async with session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
            shopper_id = await provision_invite(database, "pilot@example.com")
            secret = await create_session(
                database, Identity("shopper", shopper_id=shopper_id),
                None, 300,
            )
            decoys = [
                {"type": "accessory"}, {"brand": "Other"},
                {"model": "Other"}, {"category": "Other"},
                {"processor": "Other"}, {"ram_gb": 8}, {"storage_gb": 256},
                {"price_minor": 499}, {"price_minor": 501},
            ]
            await database.execute(insert(product), [
                _MATCH,
                dict(_MATCH, id="match-b", brand="STRASSE", capabilities=None,
                     featured_position=1),
                dict(_MATCH, id="unlisted", published=False,
                     featured_position=0),
                dict(_MATCH, id="hidden-only", published=False,
                     brand="Hidden Brand", category="Hidden Category"),
                *[
                    {**_MATCH, **decoy, "id": f"decoy-{index}",
                     "featured_position": None}
                    for index, decoy in enumerate(decoys)
                ],
            ])
            await database.execute(insert(image), [
                {
                    "product_id": product_id, "id": "cover", "alt": "Cover",
                    "storage_key": "private-image.png",
                    "content_type": "image/png",
                }
                for product_id in ("match-a", "unlisted")
            ])
            await database.execute(insert(popular_brand), [
                {"name": "Hidden Brand", "position": 0},
                {"name": "Straße", "position": 1},
            ])
            await database.execute(insert(offer), [
                {"id": "hidden", "title": "Hidden", "position": 0,
                 "published": True},
                {"id": "curated", "title": "Curated", "position": 1,
                 "published": True},
            ])
            await database.execute(insert(offer_product), [
                {"offer_id": "hidden", "product_id": "unlisted"},
                {"offer_id": "curated", "product_id": "match-a"},
                {"offer_id": "curated", "product_id": "unlisted"},
            ])
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="https://testserver",
            cookies={SESSION_COOKIE: secret},
        ) as client:
            yield client, session_factory


@pytest.mark.asyncio
async def test_catalog_intersects_filters(storefront: Storefront) -> None:
    """69e3309f9046496ba23ce33f84535b99 TASK-001 AC-001.

    Check every facet intersects and hidden matches never enter a page.
    """
    client, session_factory = storefront
    check = TestCase()
    filters = {
        "type": "laptop", "q": "  aTLaS  ", "brand": " STRASSE ",
        "category": " BUSINESS ", "processor": " core pilot ",
        "ram_gb": 16, "storage_gb": 512,
        "min_price_minor": 500, "max_price_minor": 500, "page_size": 1,
    }
    facets = {
        "type": ["laptop"], "brand": ["Straße"], "category": ["Business"],
        "processor": ["Core Pilot"], "ram_gb": [16], "storage_gb": [512],
        "price_minor_by_currency": {
            "USD": {"min_price_minor": 500, "max_price_minor": 500},
        },
    }
    for page, product_id, capabilities in (
        (1, "match-a", []), (2, "match-b", None),
    ):
        response = await client.get(_CATALOG, params={**filters, "page": page})
        payload = response.raise_for_status().json()
        check.assertEqual(payload["total"], 2)
        check.assertEqual(payload["facets"], facets)
        check.assertEqual(payload["page"], page)
        check.assertEqual(payload["page_size"], 1)
        check.assertEqual(
            [item["id"] for item in payload["items"]], [product_id],
        )
        check.assertEqual(
            payload["items"][0]["specs"]["capabilities"], capabilities,
        )

    result = await client.get(_CATALOG, params={"brand": "Hidden Brand"})
    empty = result.raise_for_status().json()
    check.assertEqual(empty["total"], 0)
    check.assertEqual(empty["items"], [])
    check.assertEqual(empty["facets"]["brand"], [])
    for params in ({"min_price_minor": 1, "max_price_minor": 0},
                   {"ram_gb": 0}, {"screen_inches": 14}, {"page": 0}):
        check.assertEqual(
            (await client.get(_CATALOG, params=params)).status_code, 422,
        )

    async with session_factory.begin() as database:
        await database.execute(
            update(product).where(product.c.id == "match-a")
            .values(**product_values(model="  Straße_100%  "))
        )
    literal = await client.get(_CATALOG, params={**filters, "q": "SSE_100%"})
    items = literal.raise_for_status().json()["items"]
    check.assertEqual([item["id"] for item in items], ["match-a"])
    wildcard = await client.get(_CATALOG, params={**filters, "q": "_%"})
    check.assertEqual(wildcard.raise_for_status().json()["total"], 0)


@pytest.mark.asyncio
async def test_unlisted_records_stay_out_of_home_detail_and_media(
    storefront: Storefront,
) -> None:
    """69e3309f9046496ba23ce33f84535b99 TASK-001 AC-001.

    Check merchandising, detail, and media apply current publication.
    """
    client, session_factory = storefront
    check = TestCase()
    response = await client.get("/api/v1/home")
    home = response.raise_for_status().json()
    check.assertEqual(
        [item["id"] for item in home["featured_products"]],
        ["match-b", "match-a"],
    )
    check.assertEqual(
        [brand["name"] for brand in home["popular_brands"]], ["Straße"],
    )
    categories = [link["name"] for link in home["categories"]]
    check.assertNotIn("Hidden Category", categories)
    check.assertEqual([card["id"] for card in home["offers"]], ["curated"])
    offered_products = home["offers"][0]["products"]
    check.assertEqual([item["id"] for item in offered_products], ["match-a"])

    unlisted = await client.get(f"{_CATALOG}/unlisted")
    check.assertEqual(unlisted.status_code, 404)
    async with session_factory() as database:
        draft = await get_product(database, "unlisted", include_unlisted=True)
        if draft is None:
            check.fail("The admin-capable lookup did not return the draft.")
        check.assertEqual(draft.images, [])
    detail = await client.get(f"{_CATALOG}/match-a")
    refs = detail.raise_for_status().json()["images"]
    url = f"{_CATALOG}/match-a/images/cover"
    check.assertEqual(refs, [{"id": "cover", "alt": "Cover", "url": url}])
    mismatch = await client.get(f"{_CATALOG}/match-b/images/cover")
    check.assertEqual(mismatch.status_code, 404)
    media = await client.get(url)
    check.assertEqual(media.raise_for_status().content, _IMAGE)
    check.assertEqual(media.headers["content-type"], "image/png")
    check.assertEqual(media.headers["cache-control"], "private, no-store")

    async with session_factory.begin() as database:
        await database.execute(
            update(product).where(product.c.id == "match-a")
            .values(published=False)
        )
    check.assertEqual((await client.get(url)).status_code, 404)
    removed_detail = await client.get(f"{_CATALOG}/match-a")
    check.assertEqual(removed_detail.status_code, 404)
    client.cookies.clear()
    check.assertEqual((await client.get(url)).status_code, 401)
