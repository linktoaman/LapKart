"""Define the simulated placement contract without payment fields."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from api.catalog.schemas import Currency

Detail = Annotated[str, Field(min_length=1, max_length=128)]


class FictionalDetails(BaseModel):
    """Accept only the synthetic preview name and address fields."""

    model_config = ConfigDict(extra="forbid")

    customer_name: Detail
    street: Detail
    city: Detail
    postal_code: Annotated[str, Field(min_length=1, max_length=24)]

    @field_validator("customer_name", "street", "city", "postal_code")
    @classmethod
    def printable_only(cls, value: str) -> str:
        """Reject nonprinting or blank values without changing the input."""
        if not value.strip() or not value.isprintable():
            raise ValueError("Use printable characters only.")
        return value


class PlacementRequest(BaseModel):
    """Submit only the opaque review, fictional details, and outcome."""

    model_config = ConfigDict(extra="forbid")

    quote_reference: Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,43}$")]
    fictional_details: FictionalDetails
    simulated_outcome: Literal["success", "decline"]


class ReceiptLine(BaseModel):
    """Record the line as purchased, independent of the live listing."""

    product_id: str
    name: str
    quantity: int
    unit_price_minor: int
    line_total_minor: int


class Receipt(BaseModel):
    """Return the committed line snapshots and server-calculated totals."""

    lines: list[ReceiptLine]
    currency: Currency
    subtotal_minor: int
    discount_minor: int
    total_minor: int


class PlacementResult(BaseModel):
    """Acknowledge the original successful placement, including on replay."""

    order_id: str
    status: Literal["Placed"] = "Placed"
    receipt: Receipt
    fictional_details: FictionalDetails
    tracking_link: str
