"""Expose cart and review operations to verified shoppers."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel, ConfigDict

from api.access.guards import ShopperIdentity
from api.cart import service
from api.cart.schemas import CartBreakdown, SetQuantity
from api.catalog.schemas import CatalogId
from api.checkout.quote import ReviewedQuote, issue_quote
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope

router = APIRouter(tags=["cart", "checkout"])
ProductId = Annotated[CatalogId, Path(alias="productId")]
_ITEM_CONFLICT_FIELDS = (
    "Each item includes `product_id`, `issue`, `allowed_quantity` and "
    "`available_quantity`. Quantities are decimal strings."
)


async def _shopper_id(identity: ShopperIdentity) -> str:
    if identity.shopper_id is None:
        raise ApiError(403)
    return identity.shopper_id


ShopperId = Annotated[str, Depends(_shopper_id)]


class QuoteRequest(BaseModel):
    """Accept an empty object, never client prices or totals."""

    model_config = ConfigDict(extra="forbid")


@router.get("/cart", response_model=CartBreakdown)
async def get_cart(
    shopper_id: ShopperId, database: UnitOfWork,
) -> CartBreakdown:
    """Retrieve the owner's cart with live prices and stock issues."""
    return await service.read_cart(database, shopper_id)


@router.put(
    "/cart/items/{productId}",
    response_model=CartBreakdown,
    responses={409: {
        "model": ErrorEnvelope,
        "description": (
            "The requested increase conflicts with the current listing. "
            + _ITEM_CONFLICT_FIELDS
        ),
    }},
)
async def put_cart_item(
    product_id: ProductId, body: SetQuantity,
    shopper_id: ShopperId, database: UnitOfWork,
) -> CartBreakdown:
    """Set an owned item's quantity and return the updated breakdown."""
    return await service.set_quantity(
        database, shopper_id, product_id, body.quantity,
    )


@router.delete("/cart/items/{productId}", response_model=CartBreakdown)
async def delete_cart_item(
    product_id: ProductId, shopper_id: ShopperId, database: UnitOfWork,
) -> CartBreakdown:
    """Remove an owned line, even if the product is no longer listed."""
    return await service.remove_item(database, shopper_id, product_id)


@router.post(
    "/checkout/quote",
    response_model=ReviewedQuote,
    responses={409: {
        "model": ErrorEnvelope,
        "description": (
            "An empty cart returns `fields.cart = empty`; invalid lines "
            "return `items`. " + _ITEM_CONFLICT_FIELDS
        ),
    }},
)
async def post_quote(
    shopper_id: ShopperId, database: UnitOfWork,
    _body: QuoteRequest | None = None,
) -> ReviewedQuote:
    """Quote the current cart without reserving stock or adding fees."""
    return await issue_quote(database, shopper_id)
