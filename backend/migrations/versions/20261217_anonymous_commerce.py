"""Create empty anonymous commerce tables without copying account data."""

import sqlalchemy as sa
from alembic import op

revision = "006_anonymous_commerce"
down_revision = "005_admin_audit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Install cart, reviewed quote, and placement persistence."""
    op.create_table(
        "anonymous_cart",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("credential_hash", sa.String(64), nullable=False),
        sa.Column("last_seen_at", sa.BigInteger, nullable=False),
        sa.Column(
            "revision", sa.BigInteger, nullable=False, server_default="0",
        ),
        sa.Column("currency", sa.String(3)),
        sa.UniqueConstraint("credential_hash"),
        sa.CheckConstraint("revision >= 0", name="nonnegative_revision"),
    )
    op.create_table(
        "anonymous_cart_item",
        sa.Column(
            "cart_id", sa.String(32),
            sa.ForeignKey("anonymous_cart.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("product_id", sa.String(64), primary_key=True),
        sa.Column("quantity", sa.Integer, nullable=False),
        sa.CheckConstraint("quantity > 0", name="positive_quantity"),
    )
    op.create_table(
        "anonymous_checkout_quote",
        sa.Column(
            "cart_id", sa.String(32),
            sa.ForeignKey("anonymous_cart.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("revision", sa.BigInteger, nullable=False),
        sa.Column("reference_hash", sa.String(64), nullable=False),
        sa.Column("review_hash", sa.String(64), nullable=False),
        sa.Column("line_hashes", sa.JSON),
        sa.CheckConstraint("revision >= 0", name="nonnegative_revision"),
    )
    op.create_table(
        "anonymous_order",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "cart_id", sa.String(32), sa.ForeignKey("anonymous_cart.id"),
            nullable=False,
        ),
        sa.Column("tracking_verifier", sa.String(64), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("fictional_details", sa.JSON, nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("subtotal_minor", sa.BigInteger, nullable=False),
        sa.Column("discount_minor", sa.BigInteger, nullable=False),
        sa.Column("total_minor", sa.BigInteger, nullable=False),
        sa.Column(
            "placed_at", sa.DateTime(timezone=True), nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("cart_id", "id"),
        sa.CheckConstraint(
            "discount_minor >= 0 AND total_minor >= 0 "
            "AND total_minor = subtotal_minor - discount_minor",
            name="consistent_totals",
        ),
    )
    op.create_table(
        "anonymous_order_line",
        sa.Column(
            "order_id", sa.String(32),
            sa.ForeignKey("anonymous_order.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("product_id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(256), nullable=False),
        sa.Column("quantity", sa.Integer, nullable=False),
        sa.Column("unit_price_minor", sa.BigInteger, nullable=False),
        sa.CheckConstraint("quantity > 0", name="positive_quantity"),
        sa.CheckConstraint("unit_price_minor >= 0", name="nonnegative_price"),
    )
    op.create_table(
        "anonymous_order_submission",
        sa.Column("cart_id", sa.String(32), primary_key=True),
        sa.Column("key_hash", sa.String(64), primary_key=True),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("order_id", sa.String(32), nullable=False, unique=True),
        sa.Column("confirmation_ciphertext", sa.LargeBinary, nullable=False),
        sa.ForeignKeyConstraint(
            ("cart_id", "order_id"),
            ("anonymous_order.cart_id", "anonymous_order.id"),
            ondelete="CASCADE", name="fk_anonymous_submission_scoped_order",
        ),
    )


def downgrade() -> None:
    """Drop only anonymous commerce tables in dependency order."""
    op.drop_table("anonymous_order_submission")
    op.drop_table("anonymous_order_line")
    op.drop_table("anonymous_order")
    op.drop_table("anonymous_checkout_quote")
    op.drop_table("anonymous_cart_item")
    op.drop_table("anonymous_cart")
