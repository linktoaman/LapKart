"""Add curated catalog and private image references to the pilot schema."""

from pathlib import Path

from alembic import op

revision = "002_catalog"
down_revision = "002_access_revocation_delivery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Apply the portable catalog SQL migration."""
    sql_file = Path(__file__).resolve().parents[1] / "002_catalog.sql"
    for statement in sql_file.read_text(encoding="utf-8").split(";"):
        if statement.strip():
            op.execute(statement.strip())


def downgrade() -> None:
    """Drop catalog data in dependency order."""
    op.drop_table("catalog_offer_product")
    op.drop_table("catalog_offer")
    op.drop_table("catalog_popular_brand")
    op.drop_table("catalog_image")
    op.drop_table("catalog_product")
