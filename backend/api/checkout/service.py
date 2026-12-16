"""Place orders inside the caller's transaction and replay committed keys."""

from hashlib import sha256
from hmac import compare_digest
from uuid import uuid4

from sqlalchemy import delete, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import (
    anonymous_cart,
    anonymous_cart_item,
    anonymous_checkout_quote,
)
from api.cart.service import lock_anonymous_cart
from api.catalog.models import product
from api.checkout.quote import validate_locked_quote
from api.checkout.schemas import PlacementRequest, PlacementResult, Receipt
from api.errors import ApiError
from api.opaque import new_secret
from api.orders.models import (
    anonymous_order,
    anonymous_order_line,
    anonymous_order_submission,
)
from api.orders.tracking_credential import (
    ConfirmationReplay,
    tracking_verifier,
)


def _digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


async def place_order(
    database: AsyncSession,
    cart_id: str,
    key: str,
    request: PlacementRequest,
) -> PlacementResult:
    """Serialize cart submissions and write all placement data together."""
    key_hash = _digest(key)
    request_hash = _digest(request.model_dump_json())
    allow_preview_key = database.get_bind().dialect.name == "sqlite"
    await lock_anonymous_cart(database, cart_id)
    submissions = anonymous_order_submission
    saved = (await database.execute(
        select(
            submissions.c.order_id, submissions.c.request_hash,
            submissions.c.confirmation_ciphertext,
        ).where(
            submissions.c.cart_id == cart_id,
            submissions.c.key_hash == key_hash,
        )
    )).one_or_none()
    if saved is not None:
        if not compare_digest(saved.request_hash, request_hash):
            raise ApiError(
                409, code="idempotency_key_conflict",
                message="This key was committed for a different request.",
                fields={"idempotency_key": "already_used"},
            )
        replay = ConfirmationReplay(
            cart_id, key_hash, request_hash, saved.order_id,
            allow_preview_key=allow_preview_key,
        )
        return PlacementResult.model_validate_json(
            replay.open(saved.confirmation_ciphertext),
        )

    reviewed = await validate_locked_quote(
        database, cart_id, request.quote_reference,
    )
    if request.simulated_outcome == "decline":
        raise ApiError(
            409, code="simulated_decline",
            message="Simulated payment declined. No order was placed.",
        )

    order_id = uuid4().hex
    credential = new_secret()
    confirmation = PlacementResult(
        order_id=order_id,
        receipt=Receipt.model_validate(reviewed.model_dump()),
        fictional_details=request.fictional_details,
        tracking_link=f"/orders/{order_id}#credential={credential}",
    )
    replay = ConfirmationReplay(
        cart_id, key_hash, request_hash, order_id,
        allow_preview_key=allow_preview_key,
    )
    ciphertext = replay.seal(confirmation.model_dump_json().encode())
    await database.execute(insert(anonymous_order).values(
        id=order_id,
        cart_id=cart_id,
        tracking_verifier=tracking_verifier(order_id, credential),
        status=confirmation.status,
        fictional_details=confirmation.fictional_details.model_dump(),
        currency=confirmation.receipt.currency,
        subtotal_minor=confirmation.receipt.subtotal_minor,
        discount_minor=confirmation.receipt.discount_minor,
        total_minor=confirmation.receipt.total_minor,
    ))
    await database.execute(insert(anonymous_order_line), [
        {
            "order_id": order_id,
            "product_id": line.product_id,
            "name": line.name,
            "quantity": line.quantity,
            "unit_price_minor": line.unit_price_minor,
        }
        for line in confirmation.receipt.lines
    ])
    for line in confirmation.receipt.lines:
        await database.execute(
            update(product).where(product.c.id == line.product_id).values(
                stock=product.c.stock - line.quantity,
                version=product.c.version + 1,
            )
        )
    await database.execute(insert(submissions).values(
        cart_id=cart_id, key_hash=key_hash, request_hash=request_hash,
        order_id=order_id, confirmation_ciphertext=ciphertext,
    ))
    await database.execute(delete(anonymous_checkout_quote).where(
        anonymous_checkout_quote.c.cart_id == cart_id,
    ))
    await database.execute(delete(anonymous_cart_item).where(
        anonymous_cart_item.c.cart_id == cart_id,
    ))
    await database.execute(
        update(anonymous_cart).where(anonymous_cart.c.id == cart_id).values(
            revision=anonymous_cart.c.revision + 1, currency=None,
        )
    )
    return confirmation
