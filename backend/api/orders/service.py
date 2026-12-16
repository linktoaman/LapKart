"""Read committed receipt snapshots with the latest order status."""

from dataclasses import dataclass, field
from datetime import UTC, datetime

from pydantic import BaseModel, field_validator
from sqlalchemy import ColumnElement, Table, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.errors import ApiError
from api.opaque import is_secret
from api.orders.exceptions import TrackingUnavailable
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    order_line,
    shopper_order,
)
from api.orders.tracking_credential import matches_tracking_credential


class OrderSummary(BaseModel):
    """Expose an order's placement time, current status, and final total."""

    id: str
    status: str
    final_total_minor: int
    currency: str
    placed_at: datetime

    @field_validator("placed_at")
    @classmethod
    def include_timezone(cls, value: datetime) -> datetime:
        """Treat timestamps from the local SQLite UTC clock as UTC."""
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


class OrderLineSnapshot(BaseModel):
    """Expose only the saved line descriptors and purchase values."""

    product_id: str
    name: str
    quantity: int
    unit_price_minor: int


class DeliverySnapshot(BaseModel):
    """Allow only shopper-facing fictional delivery fields."""

    customer_name: str
    street: str
    city: str
    postal_code: str


class OrderDetail(OrderSummary):
    """Extend a summary with stored totals, lines, and delivery details."""

    subtotal_minor: int
    discount_minor: int
    fictional_details: DeliverySnapshot
    lines: list[OrderLineSnapshot]


@dataclass(frozen=True)
class TrackingBinding:
    """Identify the order and verifier matched by a tracking credential."""

    order_id: str
    verifier: str = field(repr=False)


async def verify_tracking_binding(
    database: AsyncSession, order_id: str, credential: str,
) -> TrackingBinding:
    """Authorize an order-bound read without a cart or checkout replay."""
    if not is_secret(credential) or len(order_id) > 32 or "\x00" in order_id:
        raise TrackingUnavailable()
    verifier = await database.scalar(
        select(anonymous_order.c.tracking_verifier)
        .where(anonymous_order.c.id == order_id)
    )
    if verifier is None or not matches_tracking_credential(
        order_id, credential, verifier,
    ):
        raise TrackingUnavailable()
    return TrackingBinding(order_id, verifier)


async def read_tracked_order(
    database: AsyncSession, binding: TrackingBinding,
) -> OrderDetail:
    """Load the receipt only while its verified binding still exists."""
    receipt = await _read_receipt(
        database, anonymous_order, anonymous_order_line,
        anonymous_order.c.id == binding.order_id,
        anonymous_order.c.tracking_verifier == binding.verifier,
    )
    if receipt is None:
        raise TrackingUnavailable()
    return receipt


async def read_order(
    database: AsyncSession, shopper_id: str, order_id: str,
) -> OrderDetail:
    """Read a legacy receipt for the restricted operations service."""
    receipt = await _read_receipt(
        database, shopper_order, order_line,
        shopper_order.c.shopper_id == shopper_id,
        shopper_order.c.id == order_id,
    )
    if receipt is None:
        raise ApiError(404)
    return receipt


async def _read_receipt(
    database: AsyncSession,
    orders: Table,
    lines: Table,
    *conditions: ColumnElement[bool],
) -> OrderDetail | None:
    query = (
        select(
            orders.c.id,
            orders.c.status,
            orders.c.total_minor.label("final_total_minor"),
            orders.c.currency,
            orders.c.placed_at,
            orders.c.subtotal_minor,
            orders.c.discount_minor,
            orders.c.fictional_details,
            lines.c.product_id,
            lines.c.name,
            lines.c.quantity,
            lines.c.unit_price_minor,
        )
        .select_from(orders.outerjoin(lines))
        .where(*conditions)
        .order_by(lines.c.product_id)
    )
    rows = (await database.execute(query)).mappings().all()
    if not rows:
        return None
    snapshots = [
        OrderLineSnapshot.model_validate(row)
        for row in rows
        if row["product_id"] is not None
    ]
    return OrderDetail.model_validate({**rows[0], "lines": snapshots})
