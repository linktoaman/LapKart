"""Expose public retailer operations with same-origin browser writes."""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import Response, StreamingResponse
from fastapi.routing import APIRoute

from api.admin import catalog, orders
from api.catalog.schemas import CatalogId, Product, ProductType
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope
from api.media.service import (
    InvalidUpload,
    MediaNotFound,
    MediaStorage,
    MediaUnavailable,
    UploadPolicy,
    UploadTooLarge,
    WritableMediaStorage,
    open_image_stream,
    sanitize_upload,
)

_FIELD_ERROR_CODES = {
    "missing": "required",
    "string_too_short": "required",
    "string_too_long": "too_long",
    "too_long": "too_long",
    "greater_than": "out_of_range",
    "greater_than_equal": "out_of_range",
    "less_than_equal": "out_of_range",
}


def _catalog_field_path(location: tuple[str | int, ...]) -> str | None:
    if location[:2] == ("body", "specs") and len(location) >= 3:
        field = location[2]
        if field in catalog.EditableSpecs.model_fields:
            return f"specs.{field}"
    if len(location) == 2 and location[0] == "body":
        field = location[1]
        if field in catalog.ProductFields.model_fields:
            return str(field)
    return None


class CatalogWriteRoute(APIRoute):
    """Return only known form field paths and stable validation codes."""

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        """Translate validation errors without returning any request data."""
        handle = super().get_route_handler()

        async def validate(request: Request) -> Response:
            try:
                return await handle(request)
            except RequestValidationError as exc:
                fields = {}
                for error in exc.errors():
                    key = _catalog_field_path(tuple(error["loc"]))
                    if key is not None:
                        fields.setdefault(key, _FIELD_ERROR_CODES.get(
                            error["type"], "invalid_value",
                        ))
                raise ApiError(422, fields=fields or None) from None

        return validate


async def _require_same_origin(request: Request) -> None:
    """Check browser provenance without treating it as authorization."""
    fetch_site = request.headers.getlist("sec-fetch-site")
    origins = request.headers.getlist("origin")
    expected = f"{request.url.scheme}://{request.url.netloc}"
    if (fetch_site and fetch_site != ["same-origin"]) or (
        (origins or fetch_site) and origins != [expected]
    ):
        raise ApiError(
            403, code="invalid_origin",
            message="Retailer writes must come from this site.",
        )


router = APIRouter(prefix="/admin", tags=["admin"])
writes = APIRouter(dependencies=[Depends(_require_same_origin)])
catalog_writes = APIRouter(route_class=CatalogWriteRoute)
ProductId = Annotated[CatalogId, Path(alias="id")]
OrderId = Annotated[str, Path(alias="id", pattern=r"^[A-Za-z0-9_-]{1,32}$")]


async def _stream_resources() -> AsyncIterator[AsyncExitStack]:
    async with AsyncExitStack() as resources:
        yield resources


@router.get("/products", response_model=list[Product])
async def get_products(database: UnitOfWork) -> list[Product]:
    """List editable products, including unpublished listings."""
    return await catalog.list_products(database)


@router.get(
    "/product-spec-fields",
    response_model=dict[ProductType, list[catalog.SpecField]],
    response_model_exclude_none=True,
)
async def get_spec_fields() -> dict[ProductType, list[catalog.SpecField]]:
    """Expose compatibility field metadata to the retailer editor."""
    return catalog.spec_fields()


@catalog_writes.post("/products", status_code=201, response_model=Product)
async def post_product(
    database: UnitOfWork, payload: catalog.ProductCreate,
) -> Product:
    """Create a listing and atomically record its initial audit event."""
    return await catalog.create_product(database, payload)


@catalog_writes.patch("/products/{id}", response_model=Product)
async def edit_product(
    product_id: ProductId, database: UnitOfWork,
    payload: catalog.ProductPatch,
) -> Product:
    """Apply a versioned listing edit."""
    return await catalog.patch_product(database, product_id, payload)


@writes.delete("/products/{id}", response_model=Product)
async def remove_product(
    product_id: ProductId, database: UnitOfWork,
    payload: catalog.ExpectedVersion,
) -> Product:
    """Unpublish a versioned listing without touching purchase snapshots."""
    return await catalog.unpublish_product(
        database, product_id, payload.expected_version,
    )


@writes.post(
    "/products/{id}/images",
    status_code=201,
    response_model=Product,
    responses={
        409: {"model": ErrorEnvelope, "description": "Stale listing version."},
        413: {
            "model": ErrorEnvelope, "description": "Byte or pixel limit exceeded.",
        },
        422: {"model": ErrorEnvelope, "description": "Invalid image or input."},
        503: {
            "model": ErrorEnvelope, "description": "Image service unavailable.",
        },
    },
    openapi_extra={
        "requestBody": {
            "required": True,
            "description": "Raw image bytes; formats depend on upload policy.",
            "content": {
                media_type: {"schema": {"type": "string", "format": "binary"}}
                for media_type in (
                    "application/octet-stream", "image/png", "image/jpeg",
                    "image/webp",
                )
            },
        },
    },
)
async def upload_image(
    product_id: ProductId, request: Request, database: UnitOfWork,
    expected_version: Annotated[int, Query(ge=1, le=2**31 - 1)],
    alt: Annotated[catalog.Name, Query()],
    replace_image_id: Annotated[CatalogId | None, Query()] = None,
) -> Product:
    """Validate a bounded raw raster body before making it accessible."""
    policy: UploadPolicy | None = request.app.state.media_upload_policy
    storage: MediaStorage | None = request.app.state.media_storage
    if policy is None or not isinstance(storage, WritableMediaStorage):
        raise ApiError(503, message="Image uploads are not configured.")
    if not alt.isprintable():
        raise ApiError(422, fields={"alt": "use_printable_text"})
    try:
        content, content_type = await sanitize_upload(request.stream(), policy)
    except UploadTooLarge:
        raise ApiError(
            413, code="image_too_large",
            message="The image exceeds the approved upload limits.",
        ) from None
    except InvalidUpload:
        raise ApiError(
            422, code="invalid_image",
            message="Choose a valid, nonanimated image in an approved format.",
        ) from None
    except MediaUnavailable:
        raise ApiError(
            503, message="Image processing is unavailable.",
        ) from None
    return await catalog.attach_image(
        database, product_id, expected_version, storage, content,
        content_type, alt, replace_image_id,
    )


@router.get("/products/{id}/images/{image_id}", response_class=StreamingResponse)
async def get_image(
    product_id: ProductId, image_id: CatalogId, request: Request,
    database: UnitOfWork,
    resources: Annotated[AsyncExitStack, Depends(_stream_resources)],
) -> StreamingResponse:
    """Stream an attached retailer image even when unpublished."""
    reference = await catalog.image_reference(database, product_id, image_id)
    storage: MediaStorage | None = request.app.state.media_storage
    if storage is None:
        raise ApiError(503)
    try:
        chunks = await resources.enter_async_context(
            open_image_stream(storage, reference),
        )
    except MediaNotFound:
        raise ApiError(404) from None
    except (MediaUnavailable, OSError):
        raise ApiError(503) from None
    return StreamingResponse(
        chunks, media_type=reference.content_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/orders", response_model=list[orders.RetailerOrder])
async def get_orders(database: UnitOfWork) -> list[orders.RetailerOrder]:
    """List the public projection of committed anonymous orders."""
    return await orders.list_orders(database)


@router.get("/orders/{id}", response_model=orders.RetailerOrder)
async def get_order(
    order_id: OrderId, database: UnitOfWork, response: Response,
) -> orders.RetailerOrder:
    """Return the public order and carry the precondition in a header."""
    projection, version = await orders.get_order(database, order_id)
    response.headers[orders.STATUS_VERSION_HEADER] = str(version)
    return projection


@writes.patch("/orders/{id}/status", response_model=orders.RetailerOrder)
async def patch_status(
    order_id: OrderId, database: UnitOfWork, response: Response,
    payload: orders.StatusPatch,
) -> orders.RetailerOrder:
    """Advance or correct one order and persist its audit atomically."""
    projection, version = await orders.change_status(database, order_id, payload)
    response.headers[orders.STATUS_VERSION_HEADER] = str(version)
    return projection


writes.include_router(catalog_writes)
router.include_router(writes)
