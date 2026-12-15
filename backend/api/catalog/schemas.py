"""Define the public storefront contract and supported filters."""

from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

ProductType = Literal["laptop", "accessory"]
CatalogId = Annotated[
    str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")
]
Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]
MinorAmount = Annotated[int, Field(ge=0, le=2**63 - 1)]
Capacity = Annotated[int, Field(gt=0, le=2**31 - 1)]
Measurement = Annotated[float, Field(gt=0, allow_inf_nan=False)]
FilterText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)
]


class ProductSpecs(BaseModel):
    """Preserve unknown specs as null, not as unsupported or empty."""

    processor: str | None = None
    ram_gb: Capacity | None = None
    storage_gb: Capacity | None = None
    screen_inches: Measurement | None = None
    width_mm: Measurement | None = None
    depth_mm: Measurement | None = None
    thickness_mm: Measurement | None = None
    capabilities: list[str] | None = None
    max_screen_inches: Measurement | None = None
    max_width_mm: Measurement | None = None
    max_depth_mm: Measurement | None = None
    max_thickness_mm: Measurement | None = None
    required_capabilities: list[str] | None = None


class ImageRef(BaseModel):
    """Expose only the application's protected image route."""

    id: CatalogId
    alt: str
    url: str


class Product(BaseModel):
    """Describe one current listing without private storage data."""

    id: CatalogId
    type: ProductType
    brand: str | None
    model: str | None
    name: str
    category: str | None
    description: str | None
    price_minor: MinorAmount
    currency: Currency
    stock: Annotated[int, Field(ge=0)]
    specs: ProductSpecs
    images: list[ImageRef]
    version: Annotated[int, Field(ge=1)]
    published: bool


class CatalogFilters(BaseModel):
    """Validate the baseline facet registry and one-based pagination."""

    model_config = ConfigDict(extra="forbid")

    type: ProductType | None = None
    q: FilterText | None = None
    brand: FilterText | None = None
    category: FilterText | None = None
    min_price_minor: MinorAmount | None = None
    max_price_minor: MinorAmount | None = None
    processor: FilterText | None = None
    ram_gb: Capacity | None = None
    storage_gb: Capacity | None = None
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=24, ge=1, le=100)

    @field_validator("q", "brand", "category", "processor")
    @classmethod
    def normalize_text(cls, value: str | None) -> str | None:
        """Normalize filter case after whitespace and length validation."""
        return value.casefold() if value is not None else None

    @model_validator(mode="after")
    def check_price_range(self) -> Self:
        """Reject an inverted inclusive price range."""
        if (
            self.min_price_minor is not None
            and self.max_price_minor is not None
            and self.min_price_minor > self.max_price_minor
        ):
            raise ValueError("Minimum price cannot exceed maximum price.")
        return self


class PriceRange(BaseModel):
    """Report price bounds in one currency's minor units."""

    min_price_minor: MinorAmount
    max_price_minor: MinorAmount


class CatalogFacets(BaseModel):
    """Describe facet values across matches before pagination."""

    type: list[ProductType]
    brand: list[str]
    category: list[str]
    processor: list[str]
    ram_gb: list[Capacity]
    storage_gb: list[Capacity]
    price_minor_by_currency: dict[Currency, PriceRange]


class CatalogPage(BaseModel):
    """Return a stable page and metadata for the full matching set."""

    items: list[Product]
    total: int
    facets: CatalogFacets
    page: int
    page_size: int


class CatalogLink(BaseModel):
    """Link to a same-origin, prefiltered storefront view."""

    name: str
    url: str


class OfferCard(BaseModel):
    """Present approved merchandising without implementing discounts."""

    id: CatalogId
    title: str
    details: str | None
    products: list[Product]


class Home(BaseModel):
    """Present curated sections for active pilot sessions."""

    featured_products: list[Product]
    popular_brands: list[CatalogLink]
    categories: list[CatalogLink]
    offers: list[OfferCard]
