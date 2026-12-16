"""Declare historical tables for migrations, offline closeout and fixtures."""

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Column,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Table,
)

from api.db import Base

metadata = Base.metadata

invite = Table(
    "access_invite",
    metadata,
    Column("shopper_id", String(43), primary_key=True),
    Column("email", String(254), nullable=False),
    Column("email_key", String(254), nullable=False, unique=True),
    Column("revoked_at", BigInteger),
)

shopper_link = Table(
    "access_shopper_link",
    metadata,
    Column("verifier_hash", String(64), primary_key=True),
    Column(
        "shopper_id",
        String(43),
        ForeignKey("access_invite.shopper_id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column("expires_at", BigInteger, nullable=False),
    Column("consumed_at", BigInteger),
    Column("revoked_at", BigInteger),
    Index("ix_access_shopper_link_shopper_id", "shopper_id"),
)

federation_flow = Table(
    "access_federation_flow",
    metadata,
    Column("state_hash", String(64), primary_key=True),
    Column("browser_hash", String(64), nullable=False),
    Column("expires_at", BigInteger, nullable=False),
    Column("consumed_at", BigInteger),
)

session = Table(
    "access_session",
    metadata,
    Column("verifier_hash", String(64), primary_key=True),
    Column(
        "shopper_id",
        String(43),
        ForeignKey("access_invite.shopper_id", ondelete="CASCADE"),
    ),
    Column("staff_subject", String(512)),
    Column("staff_version", String(128)),
    Column("expires_at", BigInteger, nullable=False),
    Column("revoked_at", BigInteger),
    CheckConstraint(
        "(shopper_id IS NOT NULL AND staff_subject IS NULL) OR "
        "(shopper_id IS NULL AND staff_subject IS NOT NULL)",
        name="one_identity",
    ),
    Index("ix_access_session_shopper_id", "shopper_id"),
    Index("ix_access_session_staff_subject", "staff_subject"),
)

link_delivery_job = Table(
    "access_link_delivery_job",
    metadata,
    Column(
        "verifier_hash",
        String(64),
        ForeignKey("access_shopper_link.verifier_hash", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("encrypted_url", LargeBinary, nullable=False),
    Column("available_at", BigInteger, nullable=False),
    Column("attempts", Integer, nullable=False),
    Index("ix_access_link_delivery_job_available_at", "available_at"),
)
