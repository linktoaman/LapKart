"""Issue and validate an opaque reference to a reviewed cart."""

from hashlib import sha256
from hmac import compare_digest

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.access.service import is_secret, new_secret
from api.cart.models import cart_item, checkout_quote
from api.cart.schemas import CartBreakdown
from api.cart.service import OFFER_POLICY_VERSION, cart_snapshot, lock_cart
from api.catalog.models import product
from api.errors import ApiError


class ReviewedQuote(CartBreakdown):
    """Return the cart breakdown with its opaque review reference."""

    quote_reference: str


def _digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


def _review_hash(breakdown: CartBreakdown) -> str:
    return _digest(f"{OFFER_POLICY_VERSION}:{breakdown.model_dump_json()}")


async def _review_cart(
    database: AsyncSession, shopper_id: str,
) -> CartBreakdown:
    breakdown, conflicts = await cart_snapshot(database, shopper_id)
    if not breakdown.lines:
        raise ApiError(409, fields={"cart": "empty"})
    if conflicts:
        raise ApiError(409, items=conflicts)
    return breakdown


async def issue_quote(
    database: AsyncSession, shopper_id: str,
) -> ReviewedQuote:
    """Store only hashes and replace the owner's previous review."""
    await lock_cart(database, shopper_id)
    breakdown = await _review_cart(database, shopper_id)
    reference = new_secret()
    await database.execute(delete(checkout_quote).where(
        checkout_quote.c.shopper_id == shopper_id,
    ))
    await database.execute(insert(checkout_quote).values(
        shopper_id=shopper_id,
        reference_hash=_digest(reference),
        review_hash=_review_hash(breakdown),
    ))
    return ReviewedQuote(**breakdown.model_dump(), quote_reference=reference)


async def validate_quote(
    database: AsyncSession, shopper_id: str, reference: str,
) -> CartBreakdown:
    """Reprice a review under cart and product locks in the transaction."""
    stale = ApiError(409, fields={"quote_reference": "review_required"})
    if not is_secret(reference):
        raise stale
    await lock_cart(database, shopper_id)
    saved_hash = await database.scalar(
        select(checkout_quote.c.review_hash).where(
            checkout_quote.c.shopper_id == shopper_id,
            checkout_quote.c.reference_hash == _digest(reference),
        )
    )
    if saved_hash is None:
        raise stale
    await database.execute(
        select(product.c.id)
        .join(cart_item, cart_item.c.product_id == product.c.id)
        .where(cart_item.c.shopper_id == shopper_id)
        .order_by(product.c.id)
        .with_for_update(of=product)
    )
    breakdown = await _review_cart(database, shopper_id)
    if not compare_digest(saved_hash, _review_hash(breakdown)):
        raise stale
    return breakdown
