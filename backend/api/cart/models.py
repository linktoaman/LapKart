"""Persist cart revisions and the latest reviewed quote per shopper."""

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Column,
    ForeignKey,
    Integer,
    String,
    Table,
)

from api.db import Base

cart = Table(
    "cart",
    Base.metadata,
    Column(
        "shopper_id", String(43),
        ForeignKey("access_invite.shopper_id", ondelete="CASCADE"),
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
