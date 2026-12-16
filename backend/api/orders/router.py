"""Expose private order history and receipts to verified shoppers."""

from typing import Annotated

from fastapi import APIRouter, Path, Response

from api.cart.router import ShopperId
from api.db import UnitOfWork
from api.errors import ErrorEnvelope
from api.orders.service import (
    OrderDetail,
    OrderSummary,
    list_orders,
    read_order,
)

router = APIRouter(prefix="/orders", tags=["orders"])
OrderId = Annotated[str, Path(alias="id")]


@router.get("", response_model=list[OrderSummary])
async def get_orders(
    shopper_id: ShopperId, database: UnitOfWork, response: Response,
) -> list[OrderSummary]:
    """List the signed-in shopper's order summaries."""
    response.headers["Cache-Control"] = "private, no-store"
    return await list_orders(database, shopper_id)


@router.get(
    "/{id}",
    response_model=OrderDetail,
    responses={404: {
        "model": ErrorEnvelope,
        "description": "The requested order is unavailable.",
    }},
)
async def get_order(
    order_id: OrderId, shopper_id: ShopperId, database: UnitOfWork,
    response: Response,
) -> OrderDetail:
    """Retrieve the stored receipt for an owned order."""
    response.headers["Cache-Control"] = "private, no-store"
    return await read_order(database, shopper_id, order_id)
