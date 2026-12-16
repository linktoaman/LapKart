"""Append restricted audit events inside the caller's transaction."""

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends
from pydantic import BaseModel, field_validator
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

from api.access.guards import AdminIdentity
from api.db import Base
from api.errors import ApiError

Resource = Literal["product", "order"]
AuditValue = str | int | bool | list[str] | dict[str, int | float | None]

admin_audit = Table(
    "admin_audit",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column("actor", String(512), nullable=False),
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
    Index(
        "ix_admin_audit_resource", "resource_type", "resource_id", "occurred_at",
    ),
)


async def require_actor(identity: AdminIdentity) -> str:
    """Require a verified staff subject for attribution on every request."""
    if not identity.staff_subject:
        raise ApiError(403)
    return identity.staff_subject


AdminActor = Annotated[str, Depends(require_actor)]


class Correction(BaseModel):
    """Expose the restricted, allowlisted order correction record."""

    id: str
    actor: str
    occurred_at: datetime
    old_status: str
    new_status: str
    reason: str

    @field_validator("occurred_at")
    @classmethod
    def as_utc(cls, value: datetime) -> datetime:
        """Add UTC to timezone-naive SQLite timestamps."""
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value


async def append_event(
    database: AsyncSession,
    *,
    actor: str,
    resource_type: Resource,
    resource_id: str,
    action: str,
    before: dict[str, AuditValue] | None,
    after: dict[str, AuditValue],
    reason: str | None = None,
) -> None:
    """Persist caller-allowlisted values; do not log or commit here."""
    await database.execute(insert(admin_audit).values(
        id=uuid4().hex,
        actor=actor,
        resource_type=resource_type,
        resource_id=resource_id,
        action=action,
        occurred_at=datetime.now(UTC),
        before_data=before,
        after_data=after,
        reason=reason,
    ))
