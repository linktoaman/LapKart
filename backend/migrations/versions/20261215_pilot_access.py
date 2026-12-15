"""Create pilot identity and access proof storage."""

from pathlib import Path

from alembic import op

revision = "001_access"
down_revision = "backend_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Apply the static access schema on PostgreSQL or SQLite."""
    sql_file = Path(__file__).resolve().parents[1] / "001_access.sql"
    for statement in sql_file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            op.execute(statement.strip())


def downgrade() -> None:
    """Remove access tables in dependency order."""
    op.drop_table("access_session")
    op.drop_table("access_federation_flow")
    op.drop_table("access_shopper_link")
    op.drop_table("access_invite")
