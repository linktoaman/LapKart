"""Distinguish anonymous retailer events from offline and legacy events."""

import sqlalchemy as sa
from alembic import op

revision = "007_public_retailer_audit"
down_revision = "006_anonymous_commerce"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Preserve legacy attribution and allow identity-free events."""
    op.add_column("admin_audit", sa.Column(
        "operation_kind", sa.String(16), nullable=False,
        server_default="legacy_staff",
    ))
    with op.batch_alter_table("admin_audit") as batch:
        batch.alter_column(
            "actor", existing_type=sa.String(512), nullable=True,
        )
        batch.alter_column("operation_kind", server_default=None)
        batch.create_check_constraint(
            "ck_admin_audit_attribution",
            "(operation_kind = 'anonymous' AND actor IS NULL) OR "
            "(operation_kind IN ('offline', 'legacy_staff') "
            "AND actor IS NOT NULL)",
        )


def downgrade() -> None:
    """Restore the old schema with a non-identity label for public events."""
    with op.batch_alter_table("admin_audit") as batch:
        batch.drop_constraint("ck_admin_audit_attribution", type_="check")
    op.execute(sa.text(
        "UPDATE admin_audit SET actor = 'anonymous' WHERE actor IS NULL"
    ))
    with op.batch_alter_table("admin_audit") as batch:
        batch.drop_column("operation_kind")
        batch.alter_column(
            "actor", existing_type=sa.String(512), nullable=False,
        )
