"""Read catalog listings through the shared publication policy."""

from collections.abc import Sequence
from typing import Any
from urllib.parse import urlencode

from sqlalchemy import CTE, Select, func, or_, select
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncSession

from api.catalog.models import (
    image,
    normalize_search,
    offer,
    offer_product,
    popular_brand,
    product,
)
from api.catalog.schemas import (
    CatalogFacets,
    CatalogFilters,
    CatalogLink,
    CatalogPage,
    Home,
    ImageRef,
    OfferCard,
    Product,
    ProductSpecs,
)
from api.media.service import StoredImage


async def lock_products(
    database: AsyncSession, product_ids: Sequence[str] | Select[tuple[str]],
) -> None:
    """Acquire checkout and catalog write locks in ascending product order."""
    await database.execute(
        select(product.c.id)
        .where(product.c.id.in_(product_ids))
        .order_by(product.c.id)
        .with_for_update(of=product)
    )


def published_products(*columns: Any) -> Select:
    """Start a query for shopper-visible products, including out of stock."""
    query = select(*(columns or (product,)))
    return query.where(product.c.published.is_(True))


def _text_options(rows: list[RowMapping], field: str) -> list[str]:
    options: dict[str, str] = {}
    for row in rows:
        if key := normalize_search(row[field]):
            options.setdefault(key, row[field].strip())
    return [options[key] for key in sorted(options)]


async def _text_facet(
    database: AsyncSession, matches: CTE, field: str,
) -> list[str]:
    key = matches.c[f"{field}_search"]
    groups = (
        select(key.label("key"), func.min(matches.c.id).label("first_id"))
        .where(key != "")
        .group_by(key)
        .subquery()
    )
    query = select(groups.c.key, product.c[field]).join(
        product, product.c.id == groups.c.first_id,
    )
    options = sorted(await database.execute(query))
    return [value.strip() for _, value in options]


async def _facets(database: AsyncSession, matches: CTE) -> CatalogFacets:
    async def distinct(field: str) -> list[Any]:
        column = matches.c[field]
        query = (
            select(column)
            .where(column.is_not(None)).distinct().order_by(column)
        )
        return list(await database.scalars(query))

    prices = await database.execute(
        select(
            matches.c.currency, func.min(matches.c.price_minor),
            func.max(matches.c.price_minor),
        )
        .group_by(matches.c.currency)
        .order_by(matches.c.currency)
    )
    return CatalogFacets(
        type=await distinct("type"),
        brand=await _text_facet(database, matches, "brand"),
        category=await _text_facet(database, matches, "category"),
        processor=await _text_facet(database, matches, "processor"),
        ram_gb=await distinct("ram_gb"),
        storage_gb=await distinct("storage_gb"),
        price_minor_by_currency={
            currency: {"min_price_minor": lowest, "max_price_minor": highest}
            for currency, lowest, highest in prices
        },
    )


async def _serialize(
    database: AsyncSession, rows: list[RowMapping],
) -> list[Product]:
    images: dict[str, list[dict[str, str]]] = {}
    visible_ids = [row["id"] for row in rows if row["published"]]
    if visible_ids:
        query = (
            select(image.c.product_id, image.c.id, image.c.alt)
            .where(image.c.product_id.in_(visible_ids))
            .order_by(image.c.position, image.c.id)
        )
        for ref in (await database.execute(query)).mappings():
            images.setdefault(ref["product_id"], []).append(
                {"id": ref["id"], "alt": ref["alt"]}
            )

    results = []
    for row in rows:
        product_id = row["id"]
        refs = [
            ImageRef(
                **ref,
                url=f"/api/v1/products/{product_id}/images/{ref['id']}",
            )
            for ref in images.get(product_id, [])
        ]
        specs = ProductSpecs.model_validate(row)
        results.append(Product(**row, specs=specs, images=refs))
    return results


async def list_products(
    database: AsyncSession, filters: CatalogFilters,
) -> CatalogPage:
    """Intersect typed filters and page matches in stable ID order."""
    query = published_products(
        product.c.id, product.c.type, product.c.brand_search,
        product.c.category_search, product.c.processor_search,
        product.c.ram_gb, product.c.storage_gb, product.c.currency,
        product.c.price_minor,
    )
    for column, value in (
        (product.c.type, filters.type),
        (product.c.brand_search, filters.brand),
        (product.c.category_search, filters.category),
        (product.c.processor_search, filters.processor),
        (product.c.ram_gb, filters.ram_gb),
        (product.c.storage_gb, filters.storage_gb),
    ):
        if value is not None:
            query = query.where(column == value)
    if filters.q is not None:
        query = query.where(or_(*(
            product.c[field].contains(filters.q, autoescape=True)
            for field in ("brand_search", "model_search", "name_search")
        )))
    if filters.min_price_minor is not None:
        query = query.where(product.c.price_minor >= filters.min_price_minor)
    if filters.max_price_minor is not None:
        query = query.where(product.c.price_minor <= filters.max_price_minor)

    matches = query.cte("catalog_matches")
    offset = (filters.page - 1) * filters.page_size
    total_query = select(func.count()).select_from(matches)
    total = (await database.execute(total_query)).scalar_one()
    page_query = (
        select(product).join(matches, product.c.id == matches.c.id)
        .order_by(product.c.id).limit(filters.page_size).offset(offset)
    )
    rows = []
    if offset < total:
        rows = list((await database.execute(page_query)).mappings())
    return CatalogPage(
        items=await _serialize(database, rows),
        total=total,
        facets=await _facets(database, matches),
        page=filters.page,
        page_size=filters.page_size,
    )


async def get_product(
    database: AsyncSession, product_id: str, *, include_unlisted: bool = False,
) -> Product | None:
    """Read current data; only authorized admin callers may opt out."""
    query = select(product) if include_unlisted else published_products()
    result = await database.execute(query.where(product.c.id == product_id))
    row = result.mappings().one_or_none()
    return (await _serialize(database, [row]))[0] if row is not None else None


async def get_published_image(
    database: AsyncSession, product_id: str, image_id: str,
) -> StoredImage | None:
    """Resolve storage metadata for a current published association only."""
    query = (
        published_products(image.c.storage_key, image.c.content_type)
        .select_from(product.join(image, image.c.product_id == product.c.id))
        .where(product.c.id == product_id, image.c.id == image_id)
    )
    row = (await database.execute(query)).one_or_none()
    if row is None:
        return None
    return StoredImage(key=row.storage_key, content_type=row.content_type)


def _catalog_link(display: str, field: str, route: str) -> CatalogLink:
    query = urlencode({field: display})
    return CatalogLink(name=display, url=f"{route}?{query}")


async def get_home(database: AsyncSession) -> Home:
    """Resolve curated ordering and suppress unpublished merchandising."""
    listings = list((await database.execute(
        published_products().order_by(product.c.id)
    )).mappings())
    featured = sorted(
        (row for row in listings if row["featured_position"] is not None),
        key=lambda row: (row["featured_position"], row["id"]),
    )
    brands = await database.scalars(
        select(popular_brand.c.name).order_by(
            popular_brand.c.position, popular_brand.c.name,
        )
    )
    laptop_brands = {
        normalize_search(row["brand"])
        for row in listings if row["type"] == "laptop"
    }
    popular = {}
    for name in brands:
        key = normalize_search(name)
        if key and key in laptop_brands:
            popular.setdefault(
                key, _catalog_link(name.strip(), "brand", "/catalog"),
            )

    categories = [
        _catalog_link(name, "category", route)
        for kind, route in (
            ("laptop", "/catalog"),
            ("accessory", "/accessories"),
        )
        for name in _text_options(
            [row for row in listings if row["type"] == kind], "category",
        )
    ]
    cards = list((await database.execute(
        select(offer).where(offer.c.published.is_(True))
        .order_by(offer.c.position, offer.c.id)
    )).mappings())
    targets: dict[str, list[str]] = {}
    if cards:
        links = await database.execute(
            select(offer_product).select_from(offer_product.join(offer))
            .where(offer.c.published.is_(True))
            .order_by(offer_product.c.position, offer_product.c.product_id)
        )
        for link in links.mappings():
            targets.setdefault(link["offer_id"], []).append(link["product_id"])

    shown_ids = {row["id"] for row in featured}
    shown_ids.update(
        product_id for ids in targets.values() for product_id in ids
    )
    shown = {
        item.id: item for item in await _serialize(
            database, [row for row in listings if row["id"] in shown_ids],
        )
    }
    offers = []
    for card in cards:
        target_ids = targets.get(card["id"], [])
        items = [
            shown[product_id]
            for product_id in target_ids if product_id in shown
        ]
        if items or (not target_ids and card["details"]):
            offers.append(OfferCard(**card, products=items))

    return Home(
        featured_products=[shown[row["id"]] for row in featured],
        popular_brands=list(popular.values()),
        categories=categories,
        offers=offers,
    )
