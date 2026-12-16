"""Persist public-pilot orders separately from historical account orders."""

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    LargeBinary,
    String,
    Table,
    UniqueConstraint,
    func,
)

from api.access.models import invite
from api.cart.models import anonymous_cart
from api.db import Base

shopper_order = Table(
    "shopper_order",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column(
        "shopper_id", String(43),
        ForeignKey(invite.c.shopper_id, ondelete="CASCADE"),
        nullable=False,
    ),
    Column("status", String(32), nullable=False),
    Column("fictional_details", JSON, nullable=False),
    Column("currency", String(3), nullable=False),
    Column("subtotal_minor", BigInteger, nullable=False),
    Column("discount_minor", BigInteger, nullable=False),
    Column("total_minor", BigInteger, nullable=False),
    Column(
        "placed_at", DateTime(timezone=True), nullable=False,
        server_default=func.now(),
    ),
    UniqueConstraint("shopper_id", "id"),
    CheckConstraint(
        "discount_minor >= 0 AND total_minor >= 0 "
        "AND total_minor = subtotal_minor - discount_minor",
        name="consistent_totals",
    ),
)

order_line = Table(
    "order_line",
    Base.metadata,
    Column(
        "order_id", String(32),
        ForeignKey("shopper_order.id", ondelete="CASCADE"), primary_key=True,
    ),
    Column("product_id", String(64), primary_key=True),
    Column("name", String(256), nullable=False),
    Column("quantity", Integer, nullable=False),
    Column("unit_price_minor", BigInteger, nullable=False),
    CheckConstraint("quantity > 0", name="positive_quantity"),
    CheckConstraint("unit_price_minor >= 0", name="nonnegative_price"),
)

order_submission = Table(
    "order_submission",
    Base.metadata,
    Column("shopper_id", String(43), primary_key=True),
    Column("key_hash", String(64), primary_key=True),
    Column("request_hash", String(64), nullable=False),
    Column("order_id", String(32), nullable=False, unique=True),
    ForeignKeyConstraint(
        ("shopper_id", "order_id"),
        ("shopper_order.shopper_id", "shopper_order.id"),
        ondelete="CASCADE", name="fk_order_submission_owned_order",
    ),
)

anonymous_order = Table(
    "anonymous_order",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column(
        "cart_id", String(32), ForeignKey(anonymous_cart.c.id),
        nullable=False,
    ),
    Column("tracking_verifier", String(64), nullable=False),
    Column("status", String(32), nullable=False),
    Column("fictional_details", JSON, nullable=False),
    Column("currency", String(3), nullable=False),
    Column("subtotal_minor", BigInteger, nullable=False),
    Column("discount_minor", BigInteger, nullable=False),
    Column("total_minor", BigInteger, nullable=False),
    Column(
        "placed_at", DateTime(timezone=True), nullable=False,
        server_default=func.now(),
    ),
    UniqueConstraint("cart_id", "id"),
    CheckConstraint(
        "discount_minor >= 0 AND total_minor >= 0 "
        "AND total_minor = subtotal_minor - discount_minor",
        name="consistent_totals",
    ),
)

anonymous_order_line = Table(
    "anonymous_order_line",
    Base.metadata,
    Column(
        "order_id", String(32),
        ForeignKey("anonymous_order.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("product_id", String(64), primary_key=True),
    Column("name", String(256), nullable=False),
    Column("quantity", Integer, nullable=False),
    Column("unit_price_minor", BigInteger, nullable=False),
    CheckConstraint("quantity > 0", name="positive_quantity"),
    CheckConstraint("unit_price_minor >= 0", name="nonnegative_price"),
)

anonymous_order_submission = Table(
    "anonymous_order_submission",
    Base.metadata,
    Column("cart_id", String(32), primary_key=True),
    Column("key_hash", String(64), primary_key=True),
    Column("request_hash", String(64), nullable=False),
    Column("order_id", String(32), nullable=False, unique=True),
    Column("confirmation_ciphertext", LargeBinary, nullable=False),
    ForeignKeyConstraint(
        ("cart_id", "order_id"),
        ("anonymous_order.cart_id", "anonymous_order.id"),
        ondelete="CASCADE", name="fk_anonymous_submission_scoped_order",
    ),
)
