"""Add simulated purchase snapshots and owner-scoped successful keys."""

from pathlib import Path

from alembic import op

revision = "004_orders"
down_revision = "003_cart"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Apply the portable orders SQL migration."""
    sql_file = Path(__file__).resolve().parents[1] / "004_orders.sql"
    for statement in sql_file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            op.execute(statement.strip())


def downgrade() -> None:
    """Drop order data in dependency order and restore the quote schema."""
    op.drop_table("order_submission")
    op.drop_table("order_line")
    op.drop_table("shopper_order")
    op.drop_column("checkout_quote", "line_hashes")
