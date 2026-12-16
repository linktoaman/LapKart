"""Expose privileged catalog and order operations on a guarded router."""

from collections.abc import AsyncIterator
from contextlib import AsyncExitStack
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import StreamingResponse

from api.admin import catalog, orders
from api.admin.audit import AdminActor, require_actor
from api.catalog.schemas import CatalogId, Product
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
    sanitize_upload,
    stream_image,
    verify_image,
)
from api.orders.service import OrderSummary

router = APIRouter(
    prefix="/admin", tags=["admin"], dependencies=[Depends(require_actor)],
)
ProductId = Annotated[CatalogId, Path(alias="id")]
OrderId = Annotated[str, Path(alias="id", pattern=r"^[A-Za-z0-9_-]{1,32}$")]


async def _stream_resources() -> AsyncIterator[AsyncExitStack]:
    async with AsyncExitStack() as resources:
        yield resources


@router.get("/products", response_model=list[Product])
async def get_products(database: UnitOfWork) -> list[Product]:
    """List all staff-editable products, including unpublished listings."""
    return await catalog.list_products(database)


@router.post("/products", status_code=201, response_model=Product)
async def post_product(
    database: UnitOfWork, actor: AdminActor, payload: catalog.ProductCreate,
) -> Product:
    """Create a listing and atomically record its initial audit event."""
    return await catalog.create_product(database, actor, payload)


@router.patch("/products/{id}", response_model=Product)
async def edit_product(
    product_id: ProductId, database: UnitOfWork, actor: AdminActor,
    payload: catalog.ProductPatch,
) -> Product:
    """Apply a versioned listing edit."""
    return await catalog.patch_product(database, actor, product_id, payload)


@router.delete("/products/{id}", response_model=Product)
async def remove_product(
    product_id: ProductId, database: UnitOfWork, actor: AdminActor,
    payload: catalog.ExpectedVersion,
) -> Product:
    """Unpublish a versioned listing without touching purchase snapshots."""
    return await catalog.unpublish_product(
        database, actor, product_id, payload.expected_version,
    )


@router.post(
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
    actor: AdminActor,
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
        database, actor, product_id, expected_version, storage, content,
        content_type, alt, replace_image_id,
    )


@router.get("/products/{id}/images/{image_id}", response_class=StreamingResponse)
async def get_image(
    product_id: ProductId, image_id: CatalogId, request: Request,
    database: UnitOfWork,
    resources: Annotated[AsyncExitStack, Depends(_stream_resources)],
) -> StreamingResponse:
    """Stream an attached image to staff even if the listing is unpublished."""
    key, content_type = await catalog.image_reference(database, product_id, image_id)
    storage: MediaStorage | None = request.app.state.media_storage
    if storage is None:
        raise ApiError(503)
    try:
        reader = await resources.enter_async_context(storage.open(key))
        header = await verify_image(reader, content_type)
    except MediaNotFound:
        raise ApiError(404) from None
    except (MediaUnavailable, OSError):
        raise ApiError(503) from None
    return StreamingResponse(
        stream_image(reader, header), media_type=content_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/orders", response_model=list[OrderSummary])
async def get_orders(database: UnitOfWork) -> list[OrderSummary]:
    """List committed orders across all stages for authorized staff."""
    return await orders.list_orders(database)


@router.get("/orders/{id}", response_model=orders.AdminOrderDetail)
async def get_order(
    order_id: OrderId, database: UnitOfWork,
) -> orders.AdminOrderDetail:
    """Return the stored receipt and restricted correction history."""
    return await orders.get_order(database, order_id)


@router.patch("/orders/{id}/status", response_model=orders.AdminOrderDetail)
async def patch_status(
    order_id: OrderId, database: UnitOfWork, actor: AdminActor,
    payload: orders.StatusPatch,
) -> orders.AdminOrderDetail:
    """Advance or correct one order and persist its audit atomically."""
    return await orders.change_status(database, actor, order_id, payload)
