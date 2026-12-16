"""Resolve authorization for private tracking endpoints."""

from typing import Annotated

from fastapi import Depends, Header, Path

from api.db import UnitOfWork
from api.orders.exceptions import TrackingUnavailable
from api.orders.service import TrackingBinding, verify_tracking_binding

OrderId = Annotated[str, Path(alias="id")]
TrackingCredentials = Annotated[
    list[str] | None, Header(alias="X-Tracking-Credential"),
]


async def require_tracking_binding(
    order_id: OrderId,
    database: UnitOfWork,
    credentials: TrackingCredentials = None,
) -> TrackingBinding:
    """Verify that exactly one credential authorizes the requested order."""
    if credentials is None or len(credentials) != 1:
        raise TrackingUnavailable()
    return await verify_tracking_binding(database, order_id, credentials[0])


VerifiedTracking = Annotated[
    TrackingBinding, Depends(require_tracking_binding),
]
