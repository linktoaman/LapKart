"""Issue and validate an opaque reference to a reviewed cart."""

from hashlib import sha256
from hmac import compare_digest

from sqlalchemy import Column, delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import anonymous_cart_item as cart_item
from api.cart.models import anonymous_checkout_quote as checkout_quote
from api.cart.models import cart_item as legacy_cart_item
from api.cart.models import checkout_quote as legacy_quote
from api.cart.schemas import CartBreakdown
from api.cart.service import (
    OFFER_POLICY_VERSION,
    cart_snapshot,
    legacy_cart_snapshot,
    lock_anonymous_cart,
    lock_cart,
)
from api.catalog.service import lock_products
from api.errors import ApiError
from api.opaque import is_secret, new_secret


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


async def _store_quote(
    database: AsyncSession, scope_id: str, scope_key: Column,
    breakdown: CartBreakdown, conflicts: list[dict[str, str]],
    *, revision: int | None = None,
) -> ReviewedQuote:
    if not breakdown.lines:
        raise ApiError(409, fields={"cart": "empty"})
    if conflicts:
        raise ApiError(409, items=conflicts)
    table = scope_key.table
    reference = new_secret()
    values = {
        scope_key.key: scope_id,
        "reference_hash": _digest(reference),
        "review_hash": _review_hash(breakdown),
        "line_hashes": _line_hashes(breakdown),
    }
    if revision is not None:
        values["revision"] = revision
    await database.execute(delete(table).where(scope_key == scope_id))
    await database.execute(insert(table).values(**values))
    return ReviewedQuote(**breakdown.model_dump(), quote_reference=reference)


async def issue_quote(
    database: AsyncSession, cart_id: str,
) -> ReviewedQuote:
    """Replace the cart's previous review and store no raw reference."""
    await lock_anonymous_cart(database, cart_id)
    breakdown, conflicts = await cart_snapshot(database, cart_id)
    return await _store_quote(
        database, cart_id, checkout_quote.c.cart_id, breakdown, conflicts,
        revision=breakdown.revision,
    )


async def issue_legacy_quote(
    database: AsyncSession, shopper_id: str,
) -> ReviewedQuote:
    """Prepare a historical review without using the public quote route."""
    await lock_cart(database, shopper_id)
    breakdown, conflicts = await legacy_cart_snapshot(database, shopper_id)
    return await _store_quote(
        database, shopper_id, legacy_quote.c.shopper_id, breakdown, conflicts,
    )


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
    database: AsyncSession, cart_id: str, reference: str,
) -> CartBreakdown:
    """Reprice a review under cart and product locks in the transaction."""
    await lock_anonymous_cart(database, cart_id)
    return await validate_locked_quote(database, cart_id, reference)


async def validate_locked_quote(
    database: AsyncSession, cart_id: str, reference: str,
) -> CartBreakdown:
    """Reprice while holding the caller's cart lock and lock its products."""
    if not is_secret(reference):
        raise _stale_quote()
    saved = (await database.execute(
        select(
            checkout_quote.c.revision, checkout_quote.c.review_hash,
            checkout_quote.c.line_hashes,
        )
        .where(
            checkout_quote.c.cart_id == cart_id,
            checkout_quote.c.reference_hash == _digest(reference),
        )
    )).one_or_none()
    if saved is None:
        raise _stale_quote()
    await lock_products(
        database,
        select(cart_item.c.product_id).where(
            cart_item.c.cart_id == cart_id,
        ),
    )
    breakdown, conflicts = await cart_snapshot(database, cart_id)
    return _validate_review(
        breakdown, conflicts, saved.review_hash, saved.line_hashes,
        revision=saved.revision,
    )


async def validate_locked_legacy_quote(
    database: AsyncSession, shopper_id: str, reference: str,
) -> CartBreakdown:
    """Reprice a historical review under the caller's account cart lock."""
    if not is_secret(reference):
        raise _stale_quote()
    saved = (await database.execute(
        select(legacy_quote.c.review_hash, legacy_quote.c.line_hashes).where(
            legacy_quote.c.shopper_id == shopper_id,
            legacy_quote.c.reference_hash == _digest(reference),
        )
    )).one_or_none()
    if saved is None:
        raise _stale_quote()
    await lock_products(
        database,
        select(legacy_cart_item.c.product_id).where(
            legacy_cart_item.c.shopper_id == shopper_id,
        ),
    )
    breakdown, conflicts = await legacy_cart_snapshot(database, shopper_id)
    return _validate_review(
        breakdown, conflicts, saved.review_hash, saved.line_hashes,
    )


def _validate_review(
    breakdown: CartBreakdown, conflicts: list[dict[str, str]],
    review_hash: str, line_hashes: dict[str, str] | None,
    *, revision: int | None = None,
) -> CartBreakdown:
    if any(item["issue"] != "currency_mismatch" for item in conflicts):
        raise ApiError(
            409, code="stock_conflict",
            message="One or more items are no longer available as requested.",
            items=conflicts,
        )
    if conflicts:
        raise _stale_quote(conflicts)
    if (
        not breakdown.lines
        or (revision is not None and revision != breakdown.revision)
        or not compare_digest(review_hash, _review_hash(breakdown))
    ):
        raise _stale_quote(
            _changed_lines(line_hashes, _line_hashes(breakdown))
        )
    return breakdown
