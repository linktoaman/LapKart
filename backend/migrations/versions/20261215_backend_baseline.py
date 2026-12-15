"""Establish the migration history without adding domain tables."""

revision = "backend_baseline"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Record the initial revision without schema changes."""


def downgrade() -> None:
    """Return to the unversioned baseline without dropping domain data."""
