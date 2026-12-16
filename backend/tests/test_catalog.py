"""Verify publication and filter rules across anonymous storefront reads."""

from base64 import b64decode
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from unittest import TestCase
from unittest.mock import create_autospec
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import delete, insert, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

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
from api.db import Base, unit_of_work
from api.main import create_app
from api.media.service import LocalMediaStorage

_CATALOG = "/api/v1/products"
_STORAGE_KEY = "private-image"
_BRANDS = ("Dell", "HP", "Lenovo", "ASUS", "Apple")
_ACCESSORY_CATEGORIES = (
    "Mice", "Keyboards", "Laptop bags", "Headphones", "Cooling pads",
    "USB hubs",
)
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


@pytest.fixture
def storefront_app(tmp_path: Path) -> Iterator[FastAPI]:
    """Provide an isolated app and clear catalog dependency overrides."""
    (tmp_path / _STORAGE_KEY).write_bytes(_IMAGE)
    app = create_app(
        Settings(database_mode="local", database_url=SecretStr("sqlite://")),
        media_storage=LocalMediaStorage(tmp_path),
    )
    try:
        yield app
    finally:
        app.dependency_overrides.pop(unit_of_work, None)


@pytest_asyncio.fixture
async def storefront(storefront_app: FastAPI) -> AsyncIterator[Storefront]:
    """Create current, unlisted, and nonmatching catalog records."""
    app = storefront_app
    async with app.router.lifespan_context(app):
        session_factory = app.state.session_factory
        async with session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(Base.metadata.create_all)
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
                    "storage_key": _STORAGE_KEY,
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
        ) as client:
            yield client, session_factory


@pytest.mark.asyncio
async def test_catalog_intersects_filters(storefront: Storefront) -> None:
    """Run 7f2eed6ce94b4715afac20d347f176dc, TASK-001, AC-001.

    Check anonymous typed filters, empty results, and publication.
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
    """Run 7f2eed6ce94b4715afac20d347f176dc, TASK-001, AC-001.

    Check public merchandising, detail, and media use current publication.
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
    for product_id, image_id in (
        ("match-b", "cover"),
        ("unlisted", "cover"),
        ("missing", "cover"),
        ("match-a", _STORAGE_KEY),
    ):
        with check.subTest(product_id=product_id, image_id=image_id):
            unavailable = await client.get(
                f"{_CATALOG}/{product_id}/images/{image_id}",
            )
            check.assertEqual(unavailable.status_code, 404)
            check.assertEqual(unavailable.json()["code"], "not_found")
    media = await client.get(url)
    check.assertEqual(media.raise_for_status().content, _IMAGE)
    check.assertEqual(media.headers["content-type"], "image/png")
    check.assertEqual(media.headers["cache-control"], "private, no-store")
    check.assertEqual(media.headers["x-content-type-options"], "nosniff")

    async with session_factory.begin() as database:
        await database.execute(
            update(product).where(product.c.id == "match-a")
            .values(published=False)
        )
    check.assertEqual((await client.get(url)).status_code, 404)
    removed_detail = await client.get(f"{_CATALOG}/match-a")
    check.assertEqual(removed_detail.status_code, 404)


@pytest.mark.asyncio
async def test_removed_image_association_stops_serving_existing_object(
    storefront: Storefront, tmp_path: Path,
) -> None:
    """Run 7f2eed6ce94b4715afac20d347f176dc, TASK-001, AC-001.

    Check removing a mapping hides its bytes but not the public listing.
    """
    client, session_factory = storefront
    check = TestCase()
    detail_url = f"{_CATALOG}/match-a"
    media_url = f"{detail_url}/images/cover"
    media = await client.get(media_url)
    check.assertEqual(media.raise_for_status().content, _IMAGE)

    async with session_factory.begin() as database:
        await database.execute(delete(image).where(
            image.c.product_id == "match-a", image.c.id == "cover",
        ))

    check.assertTrue((tmp_path / _STORAGE_KEY).is_file())
    unavailable = await client.get(media_url)
    check.assertEqual(unavailable.status_code, 404)
    check.assertEqual(unavailable.json()["code"], "not_found")
    detail = await client.get(detail_url)
    check.assertEqual(detail.raise_for_status().json()["images"], [])


@pytest.mark.asyncio
async def test_empty_catalog_is_not_a_failed_read(
    storefront: Storefront, storefront_app: FastAPI,
) -> None:
    """FEAT-002 TASK-003 AC-004: Distinguish empty data from read failure."""
    client, _session_factory = storefront
    check = TestCase()
    params = {"type": "laptop", "q": "No such laptop"}
    empty = await client.get(_CATALOG, params=params)
    check.assertEqual(empty.status_code, 200)
    check.assertEqual(empty.json()["items"], [])
    check.assertEqual(empty.json()["total"], 0)

    database = create_autospec(AsyncSession, instance=True)
    database.execute.side_effect = SQLAlchemyError("Catalog read failed.")

    async def unavailable_database() -> AsyncSession:
        return database

    storefront_app.dependency_overrides[unit_of_work] = unavailable_database
    failed = await client.get(_CATALOG, params=params)
    database.execute.assert_awaited_once()
    check.assertEqual(failed.status_code, 500)
    check.assertEqual(failed.json()["code"], "internal_error")
    check.assertNotIn("items", failed.json())
    check.assertNotIn("total", failed.json())


@pytest.mark.asyncio
async def test_home_links_open_five_brands_and_six_accessory_categories(
    storefront: Storefront,
) -> None:
    """Run 7f2eed6ce94b4715afac20d347f176dc, TASK-001, AC-001.

    Check anonymous browse links expose stock, including zero stock.
    """
    client, session_factory = storefront
    check = TestCase()
    async with session_factory.begin() as database:
        await database.execute(insert(popular_brand), [
            {"name": name, "position": position + 2}
            for position, name in enumerate(_BRANDS)
        ])
        await database.execute(insert(product), [
            dict(_MATCH, id=f"brand-{index}", brand=name, stock=0,
                 featured_position=None)
            for index, name in enumerate(_BRANDS)
        ] + [
            dict(_MATCH, id=f"accessory-{index}", type="accessory",
                 category=name, stock=1, featured_position=None)
            for index, name in enumerate(_ACCESSORY_CATEGORIES)
        ])

    home = (await client.get("/api/v1/home")).raise_for_status().json()
    brands = home["popular_brands"][1:]
    categories = [
        link for link in home["categories"]
        if link["url"].startswith("/accessories?")
        and link["name"] in _ACCESSORY_CATEGORIES
    ]
    check.assertEqual([link["name"] for link in brands], list(_BRANDS))
    check.assertCountEqual(
        [link["name"] for link in categories], _ACCESSORY_CATEGORIES,
    )
    for links, names, route, field, kind, stock in (
        (brands, _BRANDS, "/catalog", "brand", "laptop", 0),
        (categories, _ACCESSORY_CATEGORIES, "/accessories", "category",
         "accessory", 1),
    ):
        for link in links:
            name = link["name"]
            with check.subTest(route=route, name=name):
                query = urlencode({field: name})
                check.assertEqual(link["url"], f"{route}?{query}")
                params = parse_qs(urlsplit(link["url"]).query)
                result = await client.get(
                    _CATALOG, params={**params, "type": kind},
                )
                items = result.raise_for_status().json()["items"]
                prefix = "brand" if kind == "laptop" else "accessory"
                product_id = f"{prefix}-{names.index(name)}"
                check.assertEqual([item["id"] for item in items], [product_id])
                check.assertEqual(items[0]["stock"], stock)
                detail = await client.get(f"{_CATALOG}/{product_id}")
                check.assertEqual(
                    detail.raise_for_status().json()["stock"], stock,
                )


@pytest.mark.asyncio
async def test_media_rejects_missing_and_mislabeled_objects(
    storefront: Storefront, tmp_path: Path,
) -> None:
    """FEAT-002 TASK-003: Serve no image for missing or invalid bytes."""
    client, _session_factory = storefront
    check = TestCase()
    media_file = tmp_path / _STORAGE_KEY
    media_url = f"{_CATALOG}/match-a/images/cover"
    media_file.write_bytes(b"Not a raster image.")
    invalid = await client.get(media_url)
    check.assertEqual(invalid.status_code, 404)
    check.assertEqual(invalid.json()["code"], "not_found")

    media_file.unlink()
    missing = await client.get(media_url)
    check.assertEqual(missing.status_code, 404)
    check.assertEqual(missing.json()["code"], "not_found")
