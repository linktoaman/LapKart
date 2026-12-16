"""Read shopper history from committed order snapshots."""

from datetime import UTC, datetime

from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.errors import ApiError
from api.orders.models import order_line, shopper_order

_SUMMARY_FIELDS = (
    shopper_order.c.id,
    shopper_order.c.status,
    shopper_order.c.total_minor.label("final_total_minor"),
    shopper_order.c.currency,
    shopper_order.c.placed_at,
)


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


async def list_orders(
    database: AsyncSession, shopper_id: str,
) -> list[OrderSummary]:
    """Return only owned orders, newest first with a stable tie-breaker."""
    query = (
        select(*_SUMMARY_FIELDS)
        .where(shopper_order.c.shopper_id == shopper_id)
        .order_by(shopper_order.c.placed_at.desc(), shopper_order.c.id.desc())
    )
    rows = (await database.execute(query)).mappings()
    return [OrderSummary.model_validate(row) for row in rows]


async def read_order(
    database: AsyncSession, shopper_id: str, order_id: str,
) -> OrderDetail:
    """Read owned order data and lines without consulting the catalog."""
    query = (
        select(
            *_SUMMARY_FIELDS,
            shopper_order.c.subtotal_minor,
            shopper_order.c.discount_minor,
            shopper_order.c.fictional_details,
            order_line.c.product_id,
            order_line.c.name,
            order_line.c.quantity,
            order_line.c.unit_price_minor,
        )
        .select_from(shopper_order.outerjoin(order_line))
        .where(
            shopper_order.c.shopper_id == shopper_id,
            shopper_order.c.id == order_id,
        )
        .order_by(order_line.c.product_id)
    )
    rows = (await database.execute(query)).mappings().all()
    if not rows:
        raise ApiError(404)
    lines = [
        OrderLineSnapshot.model_validate(row)
        for row in rows
        if row["product_id"] is not None
    ]
    return OrderDetail.model_validate({**rows[0], "lines": lines})
