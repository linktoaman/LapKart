"""Declare shared catalog tables for PostgreSQL and local SQLite."""

from collections.abc import Callable
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    false,
)
from sqlalchemy.engine import ExecutionContext

from api.db import Base

SEARCH_FIELDS = ("brand", "model", "name", "category", "processor")


def normalize_search(value: str | None) -> str:
    """Normalize catalog text independently of database locale."""
    return value.strip().casefold() if value is not None else ""


def product_values(**values: Any) -> dict[str, Any]:
    """Pair changed product fields with their persisted search values."""
    return {
        **values,
        **{
            f"{field}_search": normalize_search(values[field])
            for field in SEARCH_FIELDS if field in values
        },
    }


def _search_default(field: str) -> Callable[[ExecutionContext], str]:
    def normalize_column(context: ExecutionContext) -> str:
        return normalize_search(context.get_current_parameters().get(field))

    return normalize_column


product = Table(
    "catalog_product",
    Base.metadata,
    Column("id", String(64), primary_key=True),
    Column("type", String(16), nullable=False),
    Column("brand", String(128)),
    Column("model", String(128)),
    Column("name", String(256), nullable=False),
    Column("category", String(128)),
    Column("description", Text),
    Column("price_minor", BigInteger, nullable=False),
    Column("currency", String(3), nullable=False),
    Column("stock", Integer, nullable=False, server_default="0"),
    Column("processor", String(128)),
    Column("ram_gb", Integer),
    Column("storage_gb", Integer),
    Column("screen_inches", Float),
    Column("width_mm", Float),
    Column("depth_mm", Float),
    Column("thickness_mm", Float),
    Column("capabilities", JSON(none_as_null=True)),
    Column("max_screen_inches", Float),
    Column("max_width_mm", Float),
    Column("max_depth_mm", Float),
    Column("max_thickness_mm", Float),
    Column("required_capabilities", JSON(none_as_null=True)),
    Column("version", Integer, nullable=False, server_default="1"),
    Column("published", Boolean, nullable=False, server_default=false()),
    Column("featured_position", Integer),
    *(
        Column(
            f"{field}_search", Text, nullable=False,
            default=_search_default(field),
        )
        for field in SEARCH_FIELDS
    ),
    CheckConstraint("type IN ('laptop', 'accessory')", name="type"),
    CheckConstraint("price_minor >= 0", name="nonnegative_price"),
    CheckConstraint("stock >= 0", name="nonnegative_stock"),
    CheckConstraint("version >= 1", name="positive_version"),
    CheckConstraint(
        "ram_gb > 0 AND storage_gb > 0", name="positive_capacity"
    ),
    CheckConstraint(
        "screen_inches > 0 AND width_mm > 0 AND depth_mm > 0 "
        "AND thickness_mm > 0 AND max_screen_inches > 0 AND max_width_mm > 0 "
        "AND max_depth_mm > 0 AND max_thickness_mm > 0",
        name="positive_measurement",
    ),
    Index("ix_catalog_product_published_id", "published", "id"),
)

image = Table(
    "catalog_image",
    Base.metadata,
    Column(
        "product_id", String(64),
        ForeignKey("catalog_product.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("id", String(64), primary_key=True),
    Column("alt", String(256), nullable=False),
    Column("storage_key", String(1024), nullable=False),
    Column("content_type", String(64), nullable=False),
    Column("position", Integer, nullable=False, server_default="0"),
)

popular_brand = Table(
    "catalog_popular_brand",
    Base.metadata,
    Column("name", String(128), primary_key=True),
    Column("position", Integer, nullable=False),
)

offer = Table(
    "catalog_offer",
    Base.metadata,
    Column("id", String(64), primary_key=True),
    Column("title", String(256), nullable=False),
    Column("details", Text),
    Column("position", Integer, nullable=False),
    Column("published", Boolean, nullable=False, server_default=false()),
)

offer_product = Table(
    "catalog_offer_product",
    Base.metadata,
    Column(
        "offer_id", String(64),
        ForeignKey("catalog_offer.id", ondelete="CASCADE"), primary_key=True,
    ),
    Column(
        "product_id", String(64), ForeignKey("catalog_product.id"),
        primary_key=True,
    ),
    Column("position", Integer, nullable=False, server_default="0"),
)
