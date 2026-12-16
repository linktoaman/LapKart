"""Expose private receipts to holders of matching tracking links."""

from fastapi import APIRouter

from api.db import UnitOfWork
from api.errors import ErrorEnvelope
from api.orders.dependencies import VerifiedTracking
from api.orders.service import OrderDetail, read_tracked_order

router = APIRouter(prefix="/orders", tags=["orders"])


@router.get(
    "/{id}/tracking",
    response_model=OrderDetail,
    responses={404: {
        "model": ErrorEnvelope,
        "description": "A valid tracking link is required.",
    }},
)
async def get_tracking(
    database: UnitOfWork,
    binding: VerifiedTracking,
) -> OrderDetail:
    """Retrieve the stored receipt and current status with a private link."""
    return await read_tracked_order(database, binding)
