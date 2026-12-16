"""Expose browser-scoped cart and review operations."""

from typing import Annotated

from fastapi import APIRouter, Depends, Path

from api.access.guards import ShopperIdentity
from api.cart import service
from api.cart.credential import CartId, bootstrap_cart
from api.cart.schemas import CartBreakdown, QuoteRequest, SetQuantity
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
    """Keep unmigrated account endpoints behind the retired identity guard."""
    if identity.shopper_id is None:
        raise ApiError(403)
    return identity.shopper_id


ShopperId = Annotated[str, Depends(_shopper_id)]
BootstrapCartId = Annotated[str, Depends(bootstrap_cart)]


@router.post("/cart/bootstrap", response_model=CartBreakdown)
async def post_cart_bootstrap(
    cart_id: BootstrapCartId, database: UnitOfWork,
) -> CartBreakdown:
    """Establish a fresh browser credential or reuse an established cart."""
    return await service.read_cart(database, cart_id)


@router.get("/cart", response_model=CartBreakdown)
async def get_cart(
    cart_id: CartId, database: UnitOfWork,
) -> CartBreakdown:
    """Retrieve the browser's cart with live prices and stock issues."""
    return await service.read_cart(database, cart_id)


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
    cart_id: CartId, database: UnitOfWork,
) -> CartBreakdown:
    """Set an owned item's quantity and return the updated breakdown."""
    return await service.set_quantity(
        database, cart_id, product_id, body.quantity,
    )


@router.delete("/cart/items/{productId}", response_model=CartBreakdown)
async def delete_cart_item(
    product_id: ProductId, cart_id: CartId, database: UnitOfWork,
) -> CartBreakdown:
    """Remove an owned line, even if the product is no longer listed."""
    return await service.remove_item(database, cart_id, product_id)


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
    cart_id: CartId, database: UnitOfWork,
    _body: QuoteRequest | None = None,
) -> ReviewedQuote:
    """Quote the current cart without reserving stock or adding fees."""
    return await issue_quote(database, cart_id)
