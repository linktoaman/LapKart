"""Expose protected storefront and product-image endpoints."""

from collections.abc import AsyncIterator
from contextlib import AsyncExitStack
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import StreamingResponse

from api.access.guards import ListingIdentity
from api.catalog import service
from api.catalog.schemas import (
    CatalogFilters,
    CatalogId,
    CatalogPage,
    Home,
    Product,
)
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope
from api.media.service import (
    MediaNotFound,
    MediaStorage,
    MediaUnavailable,
    stream_image,
    verify_image,
)

router = APIRouter(tags=["catalog"])


async def _media_resources() -> AsyncIterator[AsyncExitStack]:
    async with AsyncExitStack() as resources:
        yield resources


@router.get("/home", response_model=Home, summary="Read curated home sections")
async def home(_identity: ListingIdentity, database: UnitOfWork) -> Home:
    """Return merchandising for current published listings."""
    return await service.get_home(database)


@router.get("/products", response_model=CatalogPage, summary="Search catalog")
async def products(
    _identity: ListingIdentity,
    database: UnitOfWork,
    filters: Annotated[CatalogFilters, Query()],
) -> CatalogPage:
    """Intersect supported filters and return a page of published products."""
    return await service.list_products(database, filters)


@router.get(
    "/products/{id}", response_model=Product, summary="Read a listing",
    responses={404: {"description": "Listing unavailable"}},
)
async def product_detail(
    id: CatalogId, _identity: ListingIdentity, database: UnitOfWork,
) -> Product:
    """Return the product only while it is published."""
    item = await service.get_product(database, id)
    if item is None:
        raise ApiError(404)
    return item


@router.get(
    "/products/{id}/images/{imageId}",
    response_class=StreamingResponse,
    summary="Stream a protected listing image",
    responses={
        200: {
            "description": "Verified image bytes",
            "content": {
                media_type: {"schema": {"type": "string", "format": "binary"}}
                for media_type in (
                    "image/png", "image/jpeg", "image/gif", "image/webp",
                )
            },
        },
        401: {"model": ErrorEnvelope, "description": "Session required"},
        404: {
            "model": ErrorEnvelope,
            "description": "Listing or image unavailable",
        },
        503: {"model": ErrorEnvelope, "description": "Storage unavailable"},
    },
)
async def product_image(
    id: CatalogId,
    image_id: Annotated[CatalogId, Path(alias="imageId")],
    request: Request,
    _identity: ListingIdentity,
    database: UnitOfWork,
    resources: Annotated[AsyncExitStack, Depends(_media_resources)],
) -> StreamingResponse:
    """Authorize the current product-image pair before opening its object."""
    reference = await service.get_published_image(database, id, image_id)
    if reference is None:
        raise ApiError(404)

    storage: MediaStorage | None = request.app.state.media_storage
    if storage is None:
        raise ApiError(503)
    storage_key, content_type = reference
    try:
        reader = await resources.enter_async_context(storage.open(storage_key))
        header = await verify_image(reader, content_type)
    except MediaNotFound:
        raise ApiError(404) from None
    except (MediaUnavailable, OSError):
        raise ApiError(503) from None

    return StreamingResponse(
        stream_image(reader, header),
        media_type=content_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
