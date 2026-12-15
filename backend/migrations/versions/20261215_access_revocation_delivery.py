"""Store staff revocation versions and durable shopper delivery jobs."""

import sqlalchemy as sa
from alembic import op

revision = "002_access_revocation_delivery"
down_revision = "001_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Add the version snapshot and encrypted delivery outbox."""
    op.add_column("access_session", sa.Column("staff_version", sa.String(128)))
    op.create_table(
        "access_link_delivery_job",
        sa.Column("verifier_hash", sa.String(64), nullable=False),
        sa.Column("encrypted_url", sa.LargeBinary(), nullable=False),
        sa.Column("available_at", sa.BigInteger(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint(
            "verifier_hash", name="pk_access_link_delivery_job"
        ),
        sa.ForeignKeyConstraint(
            ["verifier_hash"], ["access_shopper_link.verifier_hash"],
            name=(
                "fk_access_link_delivery_job_verifier_hash_access_shopper_link"
            ),
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_access_link_delivery_job_available_at",
        "access_link_delivery_job", ["available_at"],
    )


def downgrade() -> None:
    """Remove outbox data and invalidate staff sessions on rollback."""
    op.drop_table("access_link_delivery_job")
    op.execute("DELETE FROM access_session WHERE staff_subject IS NOT NULL")
    with op.batch_alter_table("access_session") as session:
        session.drop_column("staff_version")
