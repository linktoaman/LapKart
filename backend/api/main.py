"""Expose the LapKart FastAPI application."""

import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from time import perf_counter
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import async_sessionmaker
from starlette.datastructures import MutableHeaders
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from api.access.config import AccessSettings
from api.access.providers import AccessProviders
from api.access.router import router as access_router
from api.access.router import staff_browser_error_response
from api.admin.router import router as admin_router
from api.cart.router import router as cart_router
from api.catalog.router import router as catalog_router
from api.checkout.router import router as checkout_router
from api.compatibility.router import router as compatibility_router
from api.config import Settings
from api.db import build_engine
from api.errors import (
    handle_http_error,
    handle_validation_error,
    internal_error_response,
)
from api.media.service import LocalMediaStorage, MediaSettings, MediaStorage
from api.orders.router import router as orders_router

_request_logger = logging.getLogger("uvicorn.error.lapkart")


class _RequestTelemetry:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(
        self, scope: Scope, receive: Receive, send: Send
    ) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started_at = perf_counter()
        correlation_id = uuid4().hex
        scope.setdefault("state", {})["correlation_id"] = correlation_id
        status_code: int | None = None
        failure_type: str | None = None
        outcome = "interrupted"

        async def send_with_correlation(message: Message) -> None:
            nonlocal status_code
            is_response_start = message["type"] == "http.response.start"
            if is_response_start:
                headers = MutableHeaders(scope=message)
                headers["X-Correlation-ID"] = correlation_id
                if scope["path"].startswith("/api/v1/"):
                    if headers.get("Cache-Control") != "private, no-store":
                        headers["Cache-Control"] = "no-store"
                    headers.setdefault("Referrer-Policy", "no-referrer")
            await send(message)
            if is_response_start:
                status_code = message["status"]

        try:
            with suppress(Exception):
                try:
                    await self.app(scope, receive, send_with_correlation)
                except Exception as exc:
                    failure_type = type(exc).__name__
                    raise
                outcome = "completed"
                return

            if status_code is not None:
                raise RuntimeError("Response interrupted.") from None
            request = Request(scope)
            response = (
                staff_browser_error_response(request, 500)
                or internal_error_response(request)
            )
            await response(scope, receive, send_with_correlation)
            outcome = "completed"
        finally:
            route = scope.get("route")
            result_class = (
                f"{status_code // 100}xx" if status_code else "no_response"
            )
            _request_logger.info(
                "%s",
                json.dumps(
                    {
                        "route": getattr(route, "path", "unmatched"),
                        "result_class": result_class,
                        "outcome": outcome,
                        "failure_type": failure_type,
                        "correlation_id": correlation_id,
                        "duration_ms": round(
                            (perf_counter() - started_at) * 1000, 2
                        ),
                    }
                ),
            )


class HealthResponse(BaseModel):
    """Represent a process-only liveness response."""

    status: Literal["ok"]


api_v1 = APIRouter(prefix="/api/v1")
api_v1.include_router(access_router)
api_v1.include_router(admin_router)
api_v1.include_router(cart_router)
api_v1.include_router(catalog_router)
api_v1.include_router(checkout_router)
api_v1.include_router(compatibility_router)
api_v1.include_router(orders_router)


async def health() -> HealthResponse:
    """Report liveness without querying dependencies."""
    return HealthResponse(status="ok")


def create_app(
    settings: Settings | None = None,
    *,
    access_settings: AccessSettings | None = None,
    access_providers: AccessProviders | None = None,
    media_storage: MediaStorage | None = None,
) -> FastAPI:
    """Create the API with shared transactions and safe request telemetry."""
    runtime = settings if settings is not None else Settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        engine = build_engine(runtime)
        application.state.session_factory = async_sessionmaker(
            engine, expire_on_commit=False
        )
        access_logger = logging.getLogger("uvicorn.access")
        was_disabled = access_logger.disabled
        access_logger.disabled = True
        try:
            yield
        finally:
            access_logger.disabled = was_disabled
            await engine.dispose()

    application = FastAPI(
        title="LapKart API",
        lifespan=lifespan,
        redirect_slashes=False,
        docs_url="/api/docs" if runtime.api_docs_enabled else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if runtime.api_docs_enabled else None,
    )
    media_settings = MediaSettings()
    if media_storage is None and runtime.database_mode == "local":
        local_root = media_settings.local_root
        if local_root is not None:
            media_storage = LocalMediaStorage(local_root)
    application.state.media_storage = media_storage
    application.state.media_upload_policy = media_settings.upload_policy
    application.state.access_settings = (
        access_settings if access_settings is not None else AccessSettings()
    )
    application.state.access_providers = (
        access_providers if access_providers is not None else AccessProviders()
    )
    pilot_access = application.state.access_settings
    application.state.access_delivery_cipher = (
        pilot_access.delivery_cipher()
        if pilot_access.origin is not None
        and application.state.access_providers.link_delivery is not None
        else None
    )
    application.add_middleware(_RequestTelemetry)
    application.add_exception_handler(HTTPException, handle_http_error)
    application.add_exception_handler(
        RequestValidationError, handle_validation_error
    )
    application.add_api_route(
        "/api/health",
        health,
        methods=["GET"],
        response_model=HealthResponse,
        status_code=200,
        tags=["health"],
    )
    application.include_router(api_v1)
    return application


app = create_app()
