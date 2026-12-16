"""Protect order transitions without rewriting committed receipt data."""

from typing import Annotated, Literal, Self, get_args

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    model_validator,
)
from sqlalchemy import select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncSession

from api.admin.audit import Correction, admin_audit, append_event
from api.errors import ApiError
from api.orders.models import shopper_order
from api.orders.service import OrderDetail, OrderSummary, read_order

Status = Literal["Placed", "Packed", "Shipped", "Delivered"]
CorrectionReason = Literal[
    "Corrected a simulated scan",
    "Reversed a premature update",
    "Reconciled a missed status update",
]
_NEXT = {"Placed": "Packed", "Packed": "Shipped", "Shipped": "Delivered"}
_CORRECTION_REASONS = frozenset(get_args(CorrectionReason))


def _trim_reason(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


TrimmedReason = Annotated[CorrectionReason, BeforeValidator(_trim_reason)]


class StatusPatch(BaseModel):
    """Require an explicit mode and a reason only for corrections."""

    model_config = ConfigDict(strict=True, extra="forbid")

    expected_status: Status
    expected_status_version: Annotated[int, Field(ge=1)] | None = None
    target_status: Status
    mode: Literal["advance", "correction"]
    reason: TrimmedReason | None = None

    @model_validator(mode="after")
    def require_reason_for_correction(self) -> Self:
        """Require a fixed operational reason for corrections."""
        if self.mode == "correction" and self.reason is None:
            raise ValueError("Choose an operational correction reason.")
        if self.mode == "advance" and self.reason is not None:
            raise ValueError("Only corrections accept a reason.")
        return self


class AdminOrderDetail(OrderDetail):
    """Include correction history only on the privileged interface."""

    status_version: int
    correction_history: list[Correction]


async def list_orders(database: AsyncSession) -> list[OrderSummary]:
    """Read all committed orders without including shopper details."""
    query = select(
        shopper_order.c.id, shopper_order.c.status, shopper_order.c.currency,
        shopper_order.c.placed_at,
        shopper_order.c.total_minor.label("final_total_minor"),
    ).order_by(shopper_order.c.placed_at.desc(), shopper_order.c.id.desc())
    return [
        OrderSummary.model_validate(row)
        for row in (await database.execute(query)).mappings()
    ]


async def _order_row(
    database: AsyncSession, order_id: str, *, write: bool,
) -> RowMapping:
    order_filter = shopper_order.c.id == order_id
    if write and database.get_bind().dialect.name == "sqlite":
        await database.execute(update(shopper_order).where(order_filter).values(
            status=shopper_order.c.status,
        ))
    query = select(shopper_order).where(order_filter).with_for_update(
        of=shopper_order, read=not write,
    )
    row = (await database.execute(query)).mappings().one_or_none()
    if row is None:
        raise ApiError(404)
    return row


async def _status_events(
    database: AsyncSession, order_id: str,
) -> list[RowMapping]:
    query = select(admin_audit).where(
        admin_audit.c.resource_type == "order",
        admin_audit.c.resource_id == order_id,
    ).order_by(admin_audit.c.occurred_at, admin_audit.c.id)
    return list((await database.execute(query)).mappings())


async def _detail(
    database: AsyncSession, row: RowMapping, events: list[RowMapping],
) -> AdminOrderDetail:
    receipt = await read_order(database, row["shopper_id"], row["id"])
    history = [
        Correction(
            id=event["id"], actor=event["actor"],
            occurred_at=event["occurred_at"],
            reason=(
                event["reason"] if event["reason"] in _CORRECTION_REASONS
                else "Legacy correction reason withheld"
            ),
            old_status=event["before_data"]["status"],
            new_status=event["after_data"]["status"],
        )
        for event in events if event["action"] == "correction"
    ]
    return AdminOrderDetail(
        **receipt.model_dump(), status_version=len(events) + 1,
        correction_history=history,
    )


async def get_order(database: AsyncSession, order_id: str) -> AdminOrderDetail:
    """Read a consistent receipt and audit history under a shared lock."""
    row = await _order_row(database, order_id, write=False)
    events = await _status_events(database, order_id)
    return await _detail(database, row, events)


def _check_expected(
    current: str, events: list[RowMapping], payload: StatusPatch,
) -> None:
    expected_version = payload.expected_status_version
    if expected_version is None:
        version_matches = not any(
            event["before_data"]["status"] == current for event in events
        )
    else:
        version_matches = expected_version == len(events) + 1
    if current != payload.expected_status or not version_matches:
        raise ApiError(
            409, code="stale_order_status",
            message="Refresh the order before applying your changes again.",
            fields={"expected_status": "stale"},
        )


async def change_status(
    database: AsyncSession, actor: str, order_id: str, payload: StatusPatch,
) -> AdminOrderDetail:
    """Serialize status changes and append their audit before commit."""
    row = await _order_row(database, order_id, write=True)
    events = await _status_events(database, order_id)
    current, target = row["status"], payload.target_status
    _check_expected(current, events, payload)
    if target == current or (
        payload.mode == "advance" and _NEXT.get(current) != target
    ):
        raise ApiError(
            422, code="invalid_status_transition",
            message="Choose the next stage or use an explicit correction.",
            fields={"target_status": "transition_not_allowed"},
        )
    await database.execute(update(shopper_order).where(
        shopper_order.c.id == order_id,
    ).values(status=target))
    await append_event(
        database, actor=actor, resource_type="order", resource_id=order_id,
        action=payload.mode, before={"status": current}, after={"status": target},
        reason=payload.reason,
    )
    saved_events = await _status_events(database, order_id)
    return await _detail(database, row, saved_events)
