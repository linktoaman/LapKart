"""Issue and validate an opaque reference to a reviewed cart."""

from hashlib import sha256
from hmac import compare_digest

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.access.service import is_secret, new_secret
from api.cart.models import cart_item, checkout_quote
from api.cart.schemas import CartBreakdown
from api.cart.service import OFFER_POLICY_VERSION, cart_snapshot, lock_cart
from api.catalog.service import lock_products
from api.errors import ApiError


class ReviewedQuote(CartBreakdown):
    """Return the cart breakdown with its opaque review reference."""

    quote_reference: str


def _digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


def _review_hash(breakdown: CartBreakdown) -> str:
    return _digest(f"{OFFER_POLICY_VERSION}:{breakdown.model_dump_json()}")


def _line_hashes(breakdown: CartBreakdown) -> dict[str, str]:
    return {
        line.product_id: _digest(line.model_dump_json())
        for line in breakdown.lines
    }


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
        line_hashes=_line_hashes(breakdown),
    ))
    return ReviewedQuote(**breakdown.model_dump(), quote_reference=reference)


def _stale_quote(items: list[dict[str, str]] | None = None) -> ApiError:
    return ApiError(
        409, code="stale_quote", message="Review the current cart again.",
        fields={"quote_reference": "review_required"}, items=items,
    )


def _changed_lines(
    previous: dict[str, str] | None, current: dict[str, str],
) -> list[dict[str, str]]:
    reviewed = previous or {}
    all_ids = reviewed.keys() | current.keys()
    changed = {
        product_id for product_id in all_ids
        if reviewed.get(product_id) != current.get(product_id)
    }
    return [
        {"product_id": product_id, "issue": "review_required"}
        for product_id in sorted(changed or all_ids)
    ]


async def validate_quote(
    database: AsyncSession, shopper_id: str, reference: str,
) -> CartBreakdown:
    """Reprice a review under cart and product locks in the transaction."""
    await lock_cart(database, shopper_id)
    return await validate_locked_quote(database, shopper_id, reference)


async def validate_locked_quote(
    database: AsyncSession, shopper_id: str, reference: str,
) -> CartBreakdown:
    """Reprice while holding the caller's cart lock and lock its products."""
    if not is_secret(reference):
        raise _stale_quote()
    saved = (await database.execute(
        select(checkout_quote.c.review_hash, checkout_quote.c.line_hashes)
        .where(
            checkout_quote.c.shopper_id == shopper_id,
            checkout_quote.c.reference_hash == _digest(reference),
        )
    )).one_or_none()
    if saved is None:
        raise _stale_quote()
    await lock_products(
        database,
        select(cart_item.c.product_id).where(
            cart_item.c.shopper_id == shopper_id,
        ),
    )
    breakdown, conflicts = await cart_snapshot(database, shopper_id)
    if any(item["issue"] != "currency_mismatch" for item in conflicts):
        raise ApiError(
            409, code="stock_conflict",
            message="One or more items are no longer available as requested.",
            items=conflicts,
        )
    if conflicts:
        raise _stale_quote(conflicts)
    if not compare_digest(saved.review_hash, _review_hash(breakdown)):
        raise _stale_quote(
            _changed_lines(saved.line_hashes, _line_hashes(breakdown))
        )
    return breakdown
