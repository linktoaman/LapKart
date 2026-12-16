"""Validate and audit catalog writes against checkout's product lock."""

from collections.abc import Sequence
from typing import Annotated, Any, Literal
from uuid import uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)
from sqlalchemy import delete, insert, select, update
from sqlalchemy.engine import RowMapping
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from api.admin.audit import AuditValue, append_event
from api.catalog.models import image, normalize_search, product, product_values
from api.catalog.schemas import (
    CatalogId,
    Currency,
    ImageRef,
    MinorAmount,
    Product,
    ProductSpecs,
    ProductType,
)
from api.compatibility.rules import Check
from api.errors import ApiError
from api.media.service import MediaUnavailable, WritableMediaStorage

Version = Annotated[int, Field(strict=True, ge=1, le=2**31 - 1)]
Stock = Annotated[int, Field(strict=True, ge=0, le=2**31 - 1)]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256)
]
Label = Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)]
Token = Annotated[str, StringConstraints(max_length=128)]
Description = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=4000)
]

_ACCESSORY_SPECS = {check.value[1] for check in Check}
_LAPTOP_SPECS = ProductSpecs.model_fields.keys() - _ACCESSORY_SPECS
_AUDITED_SPECS = {
    "ram_gb", "storage_gb", "screen_inches", "width_mm", "depth_mm",
    "thickness_mm", "max_screen_inches", "max_width_mm", "max_depth_mm",
    "max_thickness_mm",
}


class EditableSpecs(ProductSpecs):
    """Reuse the typed compatibility registry without coercing inputs."""

    model_config = ConfigDict(strict=True, extra="forbid")

    processor: Label | None = None
    capabilities: Annotated[list[Token], Field(max_length=64)] | None = None
    required_capabilities: (
        Annotated[list[Token], Field(max_length=64)] | None
    ) = None

    @field_validator("processor")
    @classmethod
    def normalize_processor(cls, value: str | None) -> str | None:
        """Store a trimmed label or null if it is unknown."""
        if value and not value.isprintable():
            raise ValueError("Use a printable processor label.")
        return value or None

    @field_validator("capabilities", "required_capabilities")
    @classmethod
    def normalize_capabilities(cls, values: list[str] | None) -> list[str] | None:
        """Normalize the exact tokens used by approved compatibility rules."""
        tokens = {normalize_search(value) for value in values or []} - {""}
        if any(not token.isprintable() for token in tokens):
            raise ValueError("Use printable capability tokens.")
        return sorted(tokens) or None


class SpecField(BaseModel):
    """Describe one editor control without exposing internal validators."""

    name: str
    kind: Literal["text", "integer", "measurement", "tokens"]
    min: int | None = None
    max: int | None = None
    limit: int | None = None
    max_items: int | None = None


def spec_fields() -> dict[ProductType, list[SpecField]]:
    """Project the typed compatibility fields and write constraints."""
    groups: dict[ProductType, list[SpecField]] = {
        "laptop": [], "accessory": [],
    }
    properties = EditableSpecs.model_json_schema()["properties"]
    for name, definition in properties.items():
        schema = next(
            option for option in definition["anyOf"]
            if option["type"] != "null"
        )
        match schema["type"]:
            case "string":
                field = SpecField(
                    name=name, kind="text", limit=schema["maxLength"],
                )
            case "integer":
                field = SpecField(
                    name=name, kind="integer",
                    min=schema["exclusiveMinimum"] + 1, max=schema["maximum"],
                )
            case "number":
                field = SpecField(
                    name=name, kind="measurement",
                    min=schema["exclusiveMinimum"],
                )
            case "array":
                field = SpecField(
                    name=name, kind="tokens", max_items=schema["maxItems"],
                    limit=schema["items"]["maxLength"],
                )
            case _:
                raise ValueError("Unknown catalog specification type.")
        kind = "accessory" if name in _ACCESSORY_SPECS else "laptop"
        groups[kind].append(field)
    return groups


class ProductFields(BaseModel):
    """Describe writable listing fields; omitted patch fields are untouched."""

    model_config = ConfigDict(strict=True, extra="forbid")

    type: ProductType | None = None
    brand: Label | None = None
    model: Label | None = None
    name: Name | None = None
    category: Label | None = None
    description: Description | None = None
    price_minor: MinorAmount | None = None
    currency: Currency | None = None
    stock: Stock | None = None
    published: bool | None = None
    specs: EditableSpecs | None = None

    @field_validator("brand", "model", "name", "category", "description")
    @classmethod
    def normalize_unknown(cls, value: str | None) -> str | None:
        """Store an empty optional descriptor as unknown."""
        if value is not None and "\x00" in value:
            raise ValueError("Remove null characters from listing text.")
        return value or None

    @field_validator(
        "type", "name", "price_minor", "currency", "stock", "published",
    )
    @classmethod
    def reject_null_required_fields(cls, value: Any) -> Any:
        """Differentiate omitting a field from clearing a required field."""
        if value is None:
            raise ValueError("Required listing fields cannot be cleared.")
        return value


class ProductCreate(ProductFields):
    """Define a new product, unpublished unless explicitly requested."""

    id: CatalogId | None = None
    type: ProductType
    name: Name
    price_minor: MinorAmount
    currency: Currency
    stock: Stock = 0
    published: bool = False


class ExpectedVersion(BaseModel):
    """Associate a write with a version returned by the admin catalog."""

    model_config = ConfigDict(extra="forbid")

    expected_version: Version


class ProductPatch(ProductFields, ExpectedVersion):
    """Edit listing data, or replace the ordered list of existing images."""

    image_ids: Annotated[list[CatalogId], Field(max_length=100)] | None = None

    @field_validator("image_ids")
    @classmethod
    def unique_image_ids(cls, values: list[str] | None) -> list[str]:
        """Require a unique ordered list when changing associations."""
        if values is None or len(values) != len(set(values)):
            raise ValueError("Supply a list of distinct image IDs.")
        return values


def _spec_values(
    specs: EditableSpecs | None, kind: ProductType, *, reset: bool,
) -> dict[str, Any]:
    values = specs.model_dump(exclude_unset=True) if specs is not None else {}
    incompatible = _ACCESSORY_SPECS if kind == "laptop" else _LAPTOP_SPECS
    if any(values.get(field) is not None for field in incompatible):
        raise ApiError(
            422, code="invalid_product_specs",
            message="Use specifications appropriate to the product type.",
            fields={"specs": "wrong_product_type"},
        )
    return {**(ProductSpecs().model_dump() if reset else {}), **values}


async def _images_for(
    database: AsyncSession, product_ids: Sequence[str],
) -> dict[str, list[ImageRef]]:
    if not product_ids:
        return {}
    rows = await database.execute(
        select(image.c.product_id, image.c.id, image.c.alt)
        .where(image.c.product_id.in_(product_ids))
        .order_by(image.c.position, image.c.id)
    )
    refs: dict[str, list[ImageRef]] = {}
    for product_id, image_id, alt in rows:
        refs.setdefault(product_id, []).append(ImageRef(
            id=image_id, alt=alt,
            url=f"/api/v1/admin/products/{product_id}/images/{image_id}",
        ))
    return refs


def _serialize(row: RowMapping, refs: list[ImageRef]) -> Product:
    return Product(**row, specs=ProductSpecs.model_validate(row), images=refs)


async def list_products(database: AsyncSession) -> list[Product]:
    """Return both published and unpublished listings with current versions."""
    rows = (await database.execute(select(product).order_by(product.c.id)))
    products = rows.mappings().all()
    refs = await _images_for(database, [row["id"] for row in products])
    return [_serialize(row, refs.get(row["id"], [])) for row in products]


async def _locked_row(
    database: AsyncSession, product_id: str, expected_version: int,
) -> RowMapping:
    """Lock the same product row as checkout; reserve SQLite's writer first."""
    if database.get_bind().dialect.name == "sqlite":
        await database.execute(update(product).where(
            product.c.id == product_id,
        ).values(version=product.c.version))
    query = select(product).where(
        product.c.id == product_id,
    ).with_for_update(of=product)
    row = (await database.execute(query)).mappings().one_or_none()
    if row is None:
        raise ApiError(404)
    if row["version"] != expected_version:
        raise ApiError(
            409, code="stale_product_version",
            message="Refresh the listing before applying your changes again.",
            fields={"expected_version": "stale"},
        )
    return row


def _audit_state(listing: Product) -> dict[str, AuditValue]:
    return {
        "type": listing.type,
        "currency": listing.currency,
        "price_minor": listing.price_minor,
        "stock": listing.stock,
        "published": listing.published,
        "version": listing.version,
        "image_ids": [ref.id for ref in listing.images],
        "specs": listing.specs.model_dump(include=_AUDITED_SPECS),
    }


async def create_product(
    database: AsyncSession, actor: str, payload: ProductCreate,
) -> Product:
    """Create a valid listing and its initial audit event in one transaction."""
    data = payload.model_dump(exclude={"id", "specs"})
    values = product_values(
        **data, **_spec_values(payload.specs, payload.type, reset=True),
    )
    try:
        result = await database.execute(insert(product).values(
            id=payload.id or uuid4().hex, **values,
        ).returning(product))
    except IntegrityError:
        raise ApiError(
            409, code="product_id_exists", message="Choose a different product ID.",
        ) from None
    created = _serialize(result.mappings().one(), [])
    await append_event(
        database, actor=actor, resource_type="product", resource_id=created.id,
        action="create", before=None, after=_audit_state(created),
    )
    return created


async def _save_change(
    database: AsyncSession, actor: str, previous: Product,
    values: dict[str, Any], action: str,
) -> Product:
    result = await database.execute(
        update(product).where(product.c.id == previous.id)
        .values(**product_values(**values), version=product.c.version + 1)
        .returning(product)
    )
    refs = await _images_for(database, [previous.id])
    changed = _serialize(result.mappings().one(), refs.get(previous.id, []))
    after = _audit_state(changed)
    after["changed_fields"] = sorted(values)
    await append_event(
        database, actor=actor, resource_type="product", resource_id=changed.id,
        action=action, before=_audit_state(previous), after=after,
    )
    return changed


async def _set_images(
    database: AsyncSession, product_id: str, requested: list[str],
) -> None:
    attached = image.c.product_id == product_id
    await database.execute(delete(image).where(attached, image.c.id.not_in(requested)))
    for position, image_id in enumerate(requested):
        await database.execute(update(image).where(
            attached, image.c.id == image_id,
        ).values(position=position))


async def patch_product(
    database: AsyncSession, actor: str, product_id: str, payload: ProductPatch,
) -> Product:
    """Change only requested fields and never touch saved purchases."""
    row = await _locked_row(database, product_id, payload.expected_version)
    refs = await _images_for(database, [product_id])
    previous = _serialize(row, refs.get(product_id, []))
    fields = payload.model_dump(
        exclude_unset=True, exclude={"expected_version", "specs", "image_ids"},
    )
    kind = payload.type or previous.type
    fields.update(_spec_values(
        payload.specs, kind,
        reset=kind != previous.type or (
            "specs" in payload.model_fields_set and payload.specs is None
        ),
    ))
    if payload.image_ids is not None:
        if not set(payload.image_ids) <= {ref.id for ref in previous.images}:
            raise ApiError(
                422, code="invalid_image_association",
                message="Keep only images already attached to this listing.",
                fields={"image_ids": "not_attached"},
            )
        await _set_images(database, product_id, payload.image_ids)
    return await _save_change(database, actor, previous, fields, "update")


async def unpublish_product(
    database: AsyncSession, actor: str, product_id: str, expected_version: int,
) -> Product:
    """Remove a listing from shopping without deleting data or media."""
    row = await _locked_row(database, product_id, expected_version)
    refs = await _images_for(database, [product_id])
    previous = _serialize(row, refs.get(product_id, []))
    return await _save_change(
        database, actor, previous, {"published": False}, "unpublish",
    )


async def attach_image(
    database: AsyncSession, actor: str, product_id: str, expected_version: int,
    storage: WritableMediaStorage, content: bytes, content_type: str, alt: str,
    replace_image_id: str | None,
) -> Product:
    """Store bytes before publishing a versioned association and audit event."""
    row = await _locked_row(database, product_id, expected_version)
    refs = await _images_for(database, [product_id])
    previous = _serialize(row, refs.get(product_id, []))
    old_ids = [ref.id for ref in previous.images]
    if replace_image_id is not None and replace_image_id not in old_ids:
        raise ApiError(404)
    if replace_image_id is None and len(old_ids) >= 100:
        raise ApiError(422, message="Remove an image before adding another.")

    image_id = uuid4().hex
    key = f"admin/{product_id}/{image_id}"
    try:
        await storage.put(key, content, content_type)
    except (MediaUnavailable, OSError):
        raise ApiError(503) from None
    await database.execute(insert(image).values(
        product_id=product_id, id=image_id, storage_key=key,
        content_type=content_type, alt=alt, position=len(old_ids),
    ))
    if replace_image_id is None:
        old_ids.append(image_id)
    else:
        old_ids[old_ids.index(replace_image_id)] = image_id
    await _set_images(database, product_id, old_ids)
    return await _save_change(database, actor, previous, {}, "upload_image")


async def image_reference(
    database: AsyncSession, product_id: str, image_id: str,
) -> tuple[str, str]:
    """Resolve only an attached, private object for the guarded admin route."""
    found = (await database.execute(
        select(image.c.storage_key, image.c.content_type).where(
            image.c.product_id == product_id, image.c.id == image_id,
        )
    )).one_or_none()
    if found is None:
        raise ApiError(404)
    return found.storage_key, found.content_type
