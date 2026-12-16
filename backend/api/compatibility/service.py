"""Align current catalog data and select verified accessory matches."""

from collections.abc import Mapping, Sequence

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import or_
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncSession

from api.catalog.models import normalize_search, product
from api.catalog.schemas import CatalogId, Product, ProductSpecs
from api.catalog.service import get_product, published_products
from api.compatibility.rules import Rule, evaluate_rule

_COMPARISON_SPECS = (
    ("processor", "Processor", None),
    ("ram_gb", "RAM", "GB"),
    ("storage_gb", "Storage", "GB"),
    ("screen_inches", "Screen size", "in"),
    ("width_mm", "Width", "mm"),
    ("depth_mm", "Depth", "mm"),
    ("thickness_mm", "Thickness", "mm"),
    ("capabilities", "Ports and capabilities", None),
)
_SPEC_COLUMNS = tuple(product.c[key] for key in ProductSpecs.model_fields)


class ComparisonRow(BaseModel):
    """List comparable values in product order; null means unavailable."""

    key: str
    label: str
    unit: str | None
    values: list[int | float | str | list[str] | None] = Field(
        description="Price is in each corresponding product's minor currency "
        "units. Null entries indicate unavailable values."
    )


class Comparison(BaseModel):
    """Return ordered products and rows with matching column positions."""

    products: list[Product]
    rows: list[ComparisonRow]


class VerifiedAccessory(BaseModel):
    """Return a verified listing ID with its reason and rule version."""

    id: CatalogId
    reason: str
    rule_version: str


async def compare(
    database: AsyncSession, ids: Sequence[str],
) -> Comparison | None:
    """Align fields, or reject a selection with any unavailable laptop."""
    laptops = []
    for product_id in ids:
        laptop = await get_product(database, product_id)
        if laptop is None or laptop.type != "laptop":
            return None
        laptops.append(laptop)

    rows = [ComparisonRow(
        key="price_minor", label="Price", unit="minor currency units",
        values=[laptop.price_minor for laptop in laptops],
    )]
    rows.extend(
        ComparisonRow(
            key=key, label=label, unit=unit,
            values=[getattr(laptop.specs, key) for laptop in laptops],
        )
        for key, label, unit in _COMPARISON_SPECS
    )
    return Comparison(products=laptops, rows=rows)


def _validated_specs(row: RowMapping) -> ProductSpecs | None:
    try:
        return ProductSpecs.model_validate(row)
    except ValidationError:
        return None


async def compatible_accessories(
    database: AsyncSession, laptop_id: str, rules: Mapping[str, Rule],
) -> list[VerifiedAccessory] | None:
    """Return verified matches, or None if the laptop is unavailable."""
    laptop_filter = (product.c.id == laptop_id) & (product.c.type == "laptop")
    selection = laptop_filter
    if rules:
        selection = or_(
            laptop_filter,
            (product.c.type == "accessory")
            & product.c.category_search.in_(tuple(rules)),
        )
    query = published_products(
        product.c.id, product.c.type, product.c.category, *_SPEC_COLUMNS,
    ).where(selection).order_by(product.c.id)
    rows = (await database.execute(query)).mappings().all()
    laptop_row = next(
        (row for row in rows if row["type"] == "laptop"), None,
    )
    if laptop_row is None:
        return None
    laptop = _validated_specs(laptop_row)
    if laptop is None:
        return []

    matches = []
    for row in rows:
        if row["type"] != "accessory":
            continue
        rule = rules.get(normalize_search(row["category"]))
        if rule is None:
            continue
        accessory = _validated_specs(row)
        if accessory is not None and evaluate_rule(rule, laptop, accessory):
            matches.append(VerifiedAccessory(
                id=row["id"], reason=rule.reason, rule_version=rule.version,
            ))
    return matches
