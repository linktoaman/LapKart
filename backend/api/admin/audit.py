"""Append restricted audit events inside the caller's transaction."""

from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    DateTime,
    Index,
    String,
    Table,
    func,
    insert,
)
from sqlalchemy.ext.asyncio import AsyncSession

from api.db import Base

Resource = Literal["product", "order"]
AuditValue = str | int | bool | list[str] | dict[str, int | float | None]
ATTRIBUTION_CHECK = (
    "(operation_kind = 'anonymous' AND actor IS NULL) OR "
    "(operation_kind IN ('offline', 'legacy_staff') AND actor IS NOT NULL)"
)

admin_audit = Table(
    "admin_audit",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column("actor", String(512)),
    Column("operation_kind", String(16), nullable=False),
    Column(
        "occurred_at", DateTime(timezone=True), nullable=False,
        server_default=func.now(),
    ),
    Column("resource_type", String(16), nullable=False),
    Column("resource_id", String(64), nullable=False),
    Column("action", String(24), nullable=False),
    Column("before_data", JSON(none_as_null=True)),
    Column("after_data", JSON(none_as_null=True), nullable=False),
    Column("reason", String(240)),
    CheckConstraint("resource_type IN ('product', 'order')", name="resource"),
    CheckConstraint(ATTRIBUTION_CHECK, name="attribution"),
    Index(
        "ix_admin_audit_resource", "resource_type", "resource_id", "occurred_at",
    ),
)


async def append_event(
    database: AsyncSession,
    *,
    resource_type: Resource,
    resource_id: str,
    action: str,
    before: dict[str, AuditValue] | None,
    after: dict[str, AuditValue],
    reason: str | None = None,
    actor: str | None = None,
) -> None:
    """Persist allowlisted values; only offline callers may name an actor."""
    await database.execute(insert(admin_audit).values(
        id=uuid4().hex,
        actor=actor,
        operation_kind="anonymous" if actor is None else "offline",
        resource_type=resource_type,
        resource_id=resource_id,
        action=action,
        occurred_at=datetime.now(UTC),
        before_data=before,
        after_data=after,
        reason=reason,
    ))
