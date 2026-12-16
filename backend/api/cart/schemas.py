"""Define authoritative cart inputs and outputs."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from api.catalog.schemas import Currency

LineIssue = Literal[
    "product_unavailable", "insufficient_stock", "currency_mismatch"
]


class SetQuantity(BaseModel):
    """Set a line to an exact positive integer quantity."""

    model_config = ConfigDict(extra="forbid")

    quantity: Annotated[int, Field(strict=True, gt=0)]


class QuoteRequest(BaseModel):
    """Accept an empty object, never client cart IDs, prices, or totals."""

    model_config = ConfigDict(extra="forbid")


class CartLine(BaseModel):
    """Price a line in the cart currency or explain why it is unavailable."""

    product_id: str
    name: str | None
    quantity: int
    unit_price_minor: int | None
    line_total_minor: int | None
    available: bool
    issue: LineIssue | None = None


class CartBreakdown(BaseModel):
    """Use one currency and include only available lines in the subtotal."""

    revision: int
    lines: list[CartLine]
    subtotal_minor: int
    discount_minor: int
    total_minor: int
    currency: Currency | None
