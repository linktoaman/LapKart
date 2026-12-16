"""Expose atomic simulated placement to anonymous browser carts."""

from collections.abc import Awaitable, Callable
from typing import Annotated

from fastapi import APIRouter, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute

from api.cart.credential import CartId
from api.checkout.schemas import (
    FictionalDetails,
    PlacementRequest,
    PlacementResult,
)
from api.checkout.service import place_order
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope

IdempotencyKey = Annotated[
    str, Header(alias="Idempotency-Key", pattern=r"^[!-~]{1,128}$")
]

_SAFE_LOCATIONS = {
    ("header", "Idempotency-Key"): "idempotency_key",
    **{("body", name): name for name in PlacementRequest.model_fields},
    **{
        ("body", "fictional_details", name): f"fictional_details.{name}"
        for name in FictionalDetails.model_fields
    },
}


class _PlacementRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handler = super().get_route_handler()

        async def validate(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                fields = {
                    _SAFE_LOCATIONS.get(tuple(error["loc"]), "body"): (
                        "required" if error["type"] == "missing" else "invalid"
                    )
                    for error in exc.errors()
                }
                raise ApiError(
                    422, code="invalid_details",
                    message="Check the checkout fields and try again.",
                    fields=fields,
                ) from None

        return validate


router = APIRouter(tags=["checkout"], route_class=_PlacementRoute)


@router.post(
    "/checkout/orders",
    response_model=PlacementResult,
    status_code=201,
    responses={
        409: {"model": ErrorEnvelope, "description": (
            "Simulated decline, stock conflict, stale review, or key conflict."
        )},
        422: {
            "model": ErrorEnvelope,
            "description": "Invalid checkout input.",
        },
    },
)
async def post_order(
    body: PlacementRequest, cart_id: CartId, database: UnitOfWork,
    key: IdempotencyKey, response: Response,
) -> PlacementResult:
    """Commit one simulated placement and replay committed receipts."""
    response.headers["Cache-Control"] = "private, no-store"
    return await place_order(database, cart_id, key, body)
