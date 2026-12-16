"""Protect order transitions without rewriting committed receipt data."""

from typing import Annotated, Literal, Self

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

from api.admin.audit import admin_audit, append_event
from api.catalog.schemas import Currency, MinorAmount
from api.errors import ApiError
from api.orders.models import anonymous_order, anonymous_order_line

Status = Literal["Placed", "Packed", "Shipped", "Delivered"]
CorrectionReason = Literal[
    "Corrected a simulated scan",
    "Reversed a premature update",
    "Reconciled a missed status update",
]
STATUS_VERSION_HEADER = "X-Order-Status-Version"
_NEXT = {"Placed": "Packed", "Packed": "Shipped", "Shipped": "Delivered"}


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


class RetailerOrderLine(BaseModel):
    """Expose only the item identity, snapshot name, and quantity."""

    product_id: str
    name: str
    quantity: int


class RetailerOrder(BaseModel):
    """Allowlist the fields for every public retailer order response."""

    id: str
    lines: list[RetailerOrderLine]
    final_total_minor: MinorAmount
    currency: Currency
    status: Status


_ORDER_COLUMNS = (
    anonymous_order.c.id, anonymous_order.c.status, anonymous_order.c.currency,
    anonymous_order.c.total_minor.label("final_total_minor"),
)
_LINE_COLUMNS = (
    anonymous_order_line.c.product_id,
    anonymous_order_line.c.name,
    anonymous_order_line.c.quantity,
)


async def list_orders(database: AsyncSession) -> list[RetailerOrder]:
    """List anonymous orders and their minimal item snapshots."""
    order = anonymous_order
    line = anonymous_order_line
    query = select(*_ORDER_COLUMNS, *_LINE_COLUMNS).select_from(
        order.outerjoin(line, order.c.id == line.c.order_id),
    ).order_by(order.c.placed_at.desc(), order.c.id.desc(), line.c.product_id)
    orders: dict[str, RetailerOrder] = {}
    for row in (await database.execute(query)).mappings():
        order_id = row["id"]
        if order_id not in orders:
            orders[order_id] = RetailerOrder.model_validate(
                {**row, "lines": []},
            )
        if row["product_id"] is not None:
            item = RetailerOrderLine.model_validate(row)
            orders[order_id].lines.append(item)
    return list(orders.values())


async def _order_row(
    database: AsyncSession, order_id: str, *, write: bool,
) -> RowMapping:
    order = anonymous_order
    order_filter = order.c.id == order_id
    if write and database.get_bind().dialect.name == "sqlite":
        await database.execute(update(order).where(order_filter).values(
            status=order.c.status,
        ))
    query = select(*_ORDER_COLUMNS).where(order_filter).with_for_update(
        of=order, read=not write,
    )
    row = (await database.execute(query)).mappings().one_or_none()
    if row is None:
        raise ApiError(404)
    return row


async def _status_events(
    database: AsyncSession, order_id: str,
) -> list[RowMapping]:
    query = select(admin_audit.c.before_data).where(
        admin_audit.c.resource_type == "order",
        admin_audit.c.resource_id == order_id,
        admin_audit.c.operation_kind.in_(("anonymous", "offline")),
        admin_audit.c.action.in_(("advance", "correction")),
    )
    return list((await database.execute(query)).mappings())


async def _detail(database: AsyncSession, row: RowMapping) -> RetailerOrder:
    line = anonymous_order_line
    query = select(*_LINE_COLUMNS).where(
        line.c.order_id == row["id"],
    ).order_by(line.c.product_id)
    lines = (await database.execute(query)).mappings().all()
    return RetailerOrder.model_validate({**row, "lines": lines})


async def get_order(
    database: AsyncSession, order_id: str,
) -> tuple[RetailerOrder, int]:
    """Read the public projection and its precondition under a shared lock."""
    row = await _order_row(database, order_id, write=False)
    events = await _status_events(database, order_id)
    return await _detail(database, row), len(events) + 1


def _check_expected(
    current: str, events: list[RowMapping], payload: StatusPatch,
) -> None:
    expected_version = payload.expected_status_version
    if expected_version is None:
        version_matches = not any(
            (event["before_data"] or {}).get("status") == current
            for event in events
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
    database: AsyncSession, order_id: str, payload: StatusPatch,
) -> tuple[RetailerOrder, int]:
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
    await database.execute(update(anonymous_order).where(
        anonymous_order.c.id == order_id,
    ).values(status=target))
    await append_event(
        database, resource_type="order", resource_id=order_id,
        action=payload.mode, reason=payload.reason,
        before={"status": current}, after={"status": target},
    )
    receipt = await _detail(database, row)
    return receipt.model_copy(update={"status": target}), len(events) + 2
