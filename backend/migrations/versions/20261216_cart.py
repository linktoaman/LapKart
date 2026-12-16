"""Add owner-scoped carts, item quantities, and quote references."""

from pathlib import Path

from alembic import op

revision = "003_cart"
down_revision = "002_catalog"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Apply the portable cart SQL migration."""
    sql_file = Path(__file__).resolve().parents[1] / "003_cart.sql"
    for statement in sql_file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            op.execute(statement.strip())


def downgrade() -> None:
    """Drop reviews and carts in dependency order."""
    op.drop_table("checkout_quote")
    op.drop_table("cart_item")
    op.drop_table("cart")
