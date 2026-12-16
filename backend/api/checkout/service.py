"""Place orders inside the caller's transaction and replay committed keys."""

from hashlib import sha256
from hmac import compare_digest
from uuid import uuid4

from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import cart, cart_item, checkout_quote
from api.cart.service import lock_cart
from api.catalog.models import product
from api.checkout.quote import validate_locked_legacy_quote
from api.checkout.schemas import PlacementRequest, PlacementResult
from api.errors import ApiError
from api.orders.models import order_line, order_submission, shopper_order


def _digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


async def place_order(
    database: AsyncSession,
    shopper_id: str,
    key: str,
    request: PlacementRequest,
) -> PlacementResult:
    """Serialize owner submissions and write all placement data together."""
    key_hash = _digest(key)
    request_hash = _digest(request.model_dump_json())
    await lock_cart(database, shopper_id)
    receipt = (await database.execute(
        select(order_submission.c.order_id, order_submission.c.request_hash)
        .where(
            order_submission.c.shopper_id == shopper_id,
            order_submission.c.key_hash == key_hash,
        )
    )).one_or_none()
    if receipt is not None:
        if not compare_digest(receipt.request_hash, request_hash):
            raise ApiError(
                409, code="idempotency_key_conflict",
                message="This key was committed for a different request.",
                fields={"idempotency_key": "already_used"},
            )
        return PlacementResult(order_id=receipt.order_id)

    reviewed = await validate_locked_legacy_quote(
        database, shopper_id, request.quote_reference,
    )
    if request.simulated_outcome == "decline":
        raise ApiError(
            409, code="simulated_decline",
            message="Simulated payment declined. No order was placed.",
        )

    order_id = uuid4().hex
    await database.execute(insert(shopper_order).values(
        id=order_id,
        shopper_id=shopper_id,
        status="Placed",
        fictional_details=request.fictional_details.model_dump(),
        currency=reviewed.currency,
        subtotal_minor=reviewed.subtotal_minor,
        discount_minor=reviewed.discount_minor,
        total_minor=reviewed.total_minor,
    ))
    await database.execute(insert(order_line), [
        {
            "order_id": order_id,
            "product_id": line.product_id,
            "name": line.name,
            "quantity": line.quantity,
            "unit_price_minor": line.unit_price_minor,
        }
        for line in reviewed.lines
    ])
    for line in reviewed.lines:
        await database.execute(
            update(product).where(product.c.id == line.product_id).values(
                stock=product.c.stock - line.quantity,
                version=product.c.version + 1,
            )
        )
    await database.execute(insert(order_submission).values(
        shopper_id=shopper_id, key_hash=key_hash,
        request_hash=request_hash, order_id=order_id,
    ))
    await database.execute(delete(checkout_quote).where(
        checkout_quote.c.shopper_id == shopper_id,
    ))
    await database.execute(delete(cart_item).where(
        cart_item.c.shopper_id == shopper_id,
    ))
    await database.execute(
        update(cart).where(cart.c.shopper_id == shopper_id).values(
            revision=cart.c.revision + 1, currency=None,
        )
    )
    return PlacementResult(order_id=order_id)
