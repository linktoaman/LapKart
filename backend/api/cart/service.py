"""Store cart quantities and calculate prices from the current catalog."""

from sqlalchemy import case, delete, insert, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Row
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import cart, cart_item
from api.cart.schemas import CartBreakdown, CartLine, LineIssue
from api.catalog.models import product
from api.errors import ApiError

OFFER_POLICY_VERSION = "disabled-v1"


async def lock_cart(database: AsyncSession, shopper_id: str) -> None:
    """Create the cart if needed and serialize this shopper's writers."""
    insert_cart = (
        sqlite_insert if database.get_bind().dialect.name == "sqlite"
        else postgres_insert
    )
    await database.execute(
        insert_cart(cart).values(shopper_id=shopper_id)
        .on_conflict_do_nothing(index_elements=[cart.c.shopper_id])
    )
    await database.execute(
        select(cart.c.revision).where(cart.c.shopper_id == shopper_id)
        .with_for_update()
    )


async def _cart_rows(database: AsyncSession, shopper_id: str) -> list[Row]:
    statement = (
        select(
            cart.c.revision, cart.c.currency.label("cart_currency"),
            cart_item.c.product_id, cart_item.c.quantity,
            product.c.name, product.c.price_minor, product.c.currency,
            product.c.stock,
        )
        .select_from(cart.outerjoin(cart_item).outerjoin(
            product,
            (cart_item.c.product_id == product.c.id) & product.c.published,
        ))
        .where(cart.c.shopper_id == shopper_id)
        .order_by(cart_item.c.product_id)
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
    database: AsyncSession, shopper_id: str,
) -> tuple[CartBreakdown, list[dict[str, str]]]:
    """Price the cart and capture item conflicts from the same rows."""
    rows = await _cart_rows(database, shopper_id)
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
    database: AsyncSession, shopper_id: str,
) -> CartBreakdown:
    """Read revision, lines, and current catalog prices in one snapshot."""
    breakdown, _ = await cart_snapshot(database, shopper_id)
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
    database: AsyncSession, shopper_id: str, product_id: str, quantity: int,
) -> CartBreakdown:
    """Set the owned line without reserving stock or blocking reductions."""
    await lock_cart(database, shopper_id)
    rows = await _cart_rows(database, shopper_id)
    currency = rows[0].cart_currency
    current = next(
        (row.quantity for row in rows if row.product_id == product_id), 0,
    )
    if quantity == current:
        return await read_cart(database, shopper_id)
    if quantity > current:
        currency = await _check_increase(
            database, currency, product_id, quantity,
        )
    if current:
        await database.execute(update(cart_item).where(
            cart_item.c.shopper_id == shopper_id,
            cart_item.c.product_id == product_id,
        ).values(quantity=quantity))
    else:
        await database.execute(insert(cart_item).values(
            shopper_id=shopper_id, product_id=product_id, quantity=quantity,
        ))
    await database.execute(
        update(cart).where(cart.c.shopper_id == shopper_id)
        .values(revision=cart.c.revision + 1, currency=currency)
    )
    return await read_cart(database, shopper_id)


async def remove_item(
    database: AsyncSession, shopper_id: str, product_id: str,
) -> CartBreakdown:
    """Remove even a missing or unpublished line without changing stock."""
    await lock_cart(database, shopper_id)
    result = await database.execute(delete(cart_item).where(
        cart_item.c.shopper_id == shopper_id,
        cart_item.c.product_id == product_id,
    ).returning(cart_item.c.product_id))
    if result.scalar_one_or_none() is not None:
        has_items = select(cart_item.c.product_id).where(
            cart_item.c.shopper_id == shopper_id,
        ).exists()
        await database.execute(
            update(cart).where(cart.c.shopper_id == shopper_id).values(
                revision=cart.c.revision + 1,
                currency=case((has_items, cart.c.currency), else_=None),
            )
        )
    return await read_cart(database, shopper_id)
