"""Add restricted administrative audit events."""

from pathlib import Path

from alembic import op

revision = "005_admin_audit"
down_revision = "004_orders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Apply the portable administrative audit migration."""
    sql_file = Path(__file__).resolve().parents[1] / "005_admin_audit.sql"
    for statement in sql_file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            op.execute(statement.strip())


def downgrade() -> None:
    """Remove the audit store when explicitly downgrading the schema."""
    op.drop_table("admin_audit")
