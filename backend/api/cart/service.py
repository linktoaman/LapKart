"""Store cart quantities and calculate prices from the current catalog."""

from sqlalchemy import Column, case, delete, insert, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Row
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import anonymous_cart as cart
from api.cart.models import anonymous_cart_item as cart_item
from api.cart.models import cart as legacy_cart
from api.cart.models import cart_item as legacy_cart_item
from api.cart.schemas import CartBreakdown, CartLine, LineIssue
from api.catalog.models import product
from api.db import lock_revision
from api.errors import ApiError

OFFER_POLICY_VERSION = "disabled-v1"


async def lock_cart(database: AsyncSession, shopper_id: str) -> None:
    """Retain locking for the unmigrated, identity-guarded checkout."""
    insert_cart = (
        sqlite_insert if database.get_bind().dialect.name == "sqlite"
        else postgres_insert
    )
    await database.execute(
        insert_cart(legacy_cart).values(shopper_id=shopper_id)
        .on_conflict_do_nothing(index_elements=[legacy_cart.c.shopper_id])
    )
    await database.execute(
        select(legacy_cart.c.revision)
        .where(legacy_cart.c.shopper_id == shopper_id)
        .with_for_update()
    )


async def lock_anonymous_cart(database: AsyncSession, cart_id: str) -> None:
    """Serialize writers without creating a cart from a caller's ID."""
    revision = await lock_revision(
        database, cart.c.id, cart_id, cart.c.revision,
    )
    if revision is None:
        raise ApiError(404)


async def _cart_rows(
    database: AsyncSession, scope_id: str, cart_key: Column, item_key: Column,
) -> list[Row]:
    header = cart_key.table
    items = item_key.table
    statement = (
        select(
            header.c.revision, header.c.currency.label("cart_currency"),
            items.c.product_id, items.c.quantity,
            product.c.name, product.c.price_minor, product.c.currency,
            product.c.stock,
        )
        .select_from(header.outerjoin(items, cart_key == item_key).outerjoin(
            product,
            (items.c.product_id == product.c.id) & product.c.published,
        ))
        .where(cart_key == scope_id)
        .order_by(items.c.product_id)
    )
    return list((await database.execute(statement)).all())


def _line_issue(
    listing_currency: str | None, cart_currency: str | None,
    quantity: int, available: int,
) -> LineIssue | None:
    if listing_currency is None:
        return "product_unavailable"
    if cart_currency is not None and listing_currency != cart_currency:
        return "currency_mismatch"
    if quantity > available:
        return "insufficient_stock"
    return None


def _item_conflict(
    product_id: str, issue: LineIssue, available: int,
) -> dict[str, str]:
    return {
        "product_id": product_id,
        "issue": issue,
        "allowed_quantity": str(
            available if issue == "insufficient_stock" else 0
        ),
        "available_quantity": str(available),
    }


def _price_line(row: Row, issue: LineIssue | None) -> CartLine:
    unit_price = None if issue == "currency_mismatch" else row.price_minor
    return CartLine(
        product_id=row.product_id,
        name=row.name,
        quantity=row.quantity,
        unit_price_minor=unit_price,
        line_total_minor=(
            unit_price * row.quantity if unit_price is not None else None
        ),
        available=issue is None,
        issue=issue,
    )


async def cart_snapshot(
    database: AsyncSession, cart_id: str,
) -> tuple[CartBreakdown, list[dict[str, str]]]:
    """Price the cart and capture item conflicts from the same rows."""
    rows = await _cart_rows(database, cart_id, cart.c.id, cart_item.c.cart_id)
    return _price_cart_rows(rows)


async def legacy_cart_snapshot(
    database: AsyncSession, shopper_id: str,
) -> tuple[CartBreakdown, list[dict[str, str]]]:
    """Price only historical account rows for guarded legacy placement."""
    rows = await _cart_rows(
        database, shopper_id, legacy_cart.c.shopper_id,
        legacy_cart_item.c.shopper_id,
    )
    return _price_cart_rows(rows)


def _price_cart_rows(
    rows: list[Row],
) -> tuple[CartBreakdown, list[dict[str, str]]]:
    currency = rows[0].cart_currency if rows else None
    lines = []
    conflicts = []
    for row in rows:
        if row.product_id is None:
            continue
        available = row.stock if row.stock is not None else 0
        issue = _line_issue(row.currency, currency, row.quantity, available)
        lines.append(_price_line(row, issue))
        if issue is not None:
            conflicts.append(_item_conflict(row.product_id, issue, available))
    subtotal = sum(
        line.line_total_minor for line in lines
        if line.available and line.line_total_minor is not None
    )
    discount = 0
    breakdown = CartBreakdown(
        revision=rows[0].revision if rows else 0,
        lines=lines,
        subtotal_minor=subtotal,
        discount_minor=discount,
        total_minor=subtotal - discount,
        currency=currency,
    )
    return breakdown, conflicts


async def read_cart(
    database: AsyncSession, cart_id: str,
) -> CartBreakdown:
    """Read revision, lines, and current catalog prices in one snapshot."""
    breakdown, _ = await cart_snapshot(database, cart_id)
    return breakdown


async def _check_increase(
    database: AsyncSession, currency: str | None, product_id: str,
    quantity: int,
) -> str | None:
    result = await database.execute(
        select(product.c.stock, product.c.currency)
        .where(product.c.id == product_id, product.c.published)
        .with_for_update(read=True)
    )
    listing = result.one_or_none()
    available = listing.stock if listing is not None else 0
    listing_currency = listing.currency if listing is not None else None
    issue = _line_issue(listing_currency, currency, quantity, available)
    if issue is not None:
        conflict = _item_conflict(product_id, issue, available)
        raise ApiError(409, items=[conflict])
    return listing_currency


async def set_quantity(
    database: AsyncSession, cart_id: str, product_id: str, quantity: int,
) -> CartBreakdown:
    """Set a line without reserving stock or blocking reductions."""
    await lock_anonymous_cart(database, cart_id)
    return await _set_locked_quantity(
        database, cart_id, product_id, quantity, cart.c.id,
        cart_item.c.cart_id,
    )


async def set_legacy_quantity(
    database: AsyncSession, shopper_id: str, product_id: str, quantity: int,
) -> CartBreakdown:
    """Set up a historical account cart without using public cart routes."""
    await lock_cart(database, shopper_id)
    return await _set_locked_quantity(
        database, shopper_id, product_id, quantity, legacy_cart.c.shopper_id,
        legacy_cart_item.c.shopper_id,
    )


async def _set_locked_quantity(
    database: AsyncSession, scope_id: str, product_id: str, quantity: int,
    cart_key: Column, item_key: Column,
) -> CartBreakdown:
    rows = await _cart_rows(database, scope_id, cart_key, item_key)
    currency = rows[0].cart_currency
    current = next(
        (row.quantity for row in rows if row.product_id == product_id), 0,
    )
    if quantity == current:
        return _price_cart_rows(rows)[0]
    if quantity > current:
        currency = await _check_increase(
            database, currency, product_id, quantity,
        )
    items = item_key.table
    if current:
        await database.execute(update(items).where(
            item_key == scope_id,
            items.c.product_id == product_id,
        ).values(quantity=quantity))
    else:
        await database.execute(insert(items).values(
            {item_key: scope_id, items.c.product_id: product_id,
             items.c.quantity: quantity},
        ))
    header = cart_key.table
    await database.execute(
        update(header).where(cart_key == scope_id)
        .values(revision=header.c.revision + 1, currency=currency)
    )
    rows = await _cart_rows(database, scope_id, cart_key, item_key)
    return _price_cart_rows(rows)[0]


async def remove_item(
    database: AsyncSession, cart_id: str, product_id: str,
) -> CartBreakdown:
    """Remove even a missing or unpublished line without changing stock."""
    await lock_anonymous_cart(database, cart_id)
    result = await database.execute(delete(cart_item).where(
        cart_item.c.cart_id == cart_id,
        cart_item.c.product_id == product_id,
    ).returning(cart_item.c.product_id))
    if result.scalar_one_or_none() is not None:
        has_items = select(cart_item.c.product_id).where(
            cart_item.c.cart_id == cart_id,
        ).exists()
        await database.execute(
            update(cart).where(cart.c.id == cart_id).values(
                revision=cart.c.revision + 1,
                currency=case((has_items, cart.c.currency), else_=None),
            )
        )
    return await read_cart(database, cart_id)
