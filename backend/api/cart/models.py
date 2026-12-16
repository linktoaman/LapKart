"""Persist anonymous carts alongside the historical closeout tables."""

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Column,
    ForeignKey,
    Integer,
    String,
    Table,
    UniqueConstraint,
)

from api.access.models import invite
from api.db import Base

cart = Table(
    "cart",
    Base.metadata,
    Column(
        "shopper_id", String(43),
        ForeignKey(invite.c.shopper_id, ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("revision", BigInteger, nullable=False, server_default="0"),
    Column("currency", String(3)),
    CheckConstraint("revision >= 0", name="nonnegative_revision"),
)

cart_item = Table(
    "cart_item",
    Base.metadata,
    Column(
        "shopper_id", String(43),
        ForeignKey("cart.shopper_id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("product_id", String(64), primary_key=True),
    Column("quantity", Integer, nullable=False),
    CheckConstraint("quantity > 0", name="positive_quantity"),
)

checkout_quote = Table(
    "checkout_quote",
    Base.metadata,
    Column(
        "shopper_id", String(43),
        ForeignKey("cart.shopper_id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("reference_hash", String(64), nullable=False),
    Column("review_hash", String(64), nullable=False),
    Column("line_hashes", JSON),
)

anonymous_cart = Table(
    "anonymous_cart",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column("credential_hash", String(64), nullable=False),
    Column("last_seen_at", BigInteger, nullable=False),
    Column("revision", BigInteger, nullable=False, server_default="0"),
    Column("currency", String(3)),
    UniqueConstraint("credential_hash"),
    CheckConstraint("revision >= 0", name="nonnegative_revision"),
)

anonymous_cart_item = Table(
    "anonymous_cart_item",
    Base.metadata,
    Column(
        "cart_id", String(32),
        ForeignKey("anonymous_cart.id", ondelete="CASCADE"), primary_key=True,
    ),
    Column("product_id", String(64), primary_key=True),
    Column("quantity", Integer, nullable=False),
    CheckConstraint("quantity > 0", name="positive_quantity"),
)

anonymous_checkout_quote = Table(
    "anonymous_checkout_quote",
    Base.metadata,
    Column(
        "cart_id", String(32),
        ForeignKey("anonymous_cart.id", ondelete="CASCADE"), primary_key=True,
    ),
    Column("revision", BigInteger, nullable=False),
    Column("reference_hash", String(64), nullable=False),
    Column("review_hash", String(64), nullable=False),
    Column("line_hashes", JSON),
    CheckConstraint("revision >= 0", name="nonnegative_revision"),
)
