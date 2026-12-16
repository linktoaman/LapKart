"""Resolve anonymous cart credentials without trusting browser cart IDs."""

from functools import lru_cache
from hashlib import sha256
from time import time
from typing import Annotated
from uuid import uuid4

from fastapi import Depends, Request, Response
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import case, insert, update
from sqlalchemy.ext.asyncio import AsyncSession

from api.cart.models import anonymous_cart
from api.db import UnitOfWork
from api.errors import ApiError
from api.opaque import is_secret, new_secret

CART_COOKIE = "__Host-lapkart-cart"


class CartSettings(BaseSettings):
    """Configure provisional rolling lifetimes independently of tracking."""

    model_config = SettingsConfigDict(env_prefix="LAPKART_CART_")

    cookie_max_age_seconds: Annotated[int, Field(gt=0)] = 604_800
    inactivity_seconds: Annotated[int, Field(gt=0)] = 604_800


@lru_cache
def _cart_settings() -> CartSettings:
    return CartSettings()


def _credential_hash(secret: str) -> str:
    return sha256(secret.encode("ascii")).hexdigest()


async def create_cart(database: AsyncSession) -> tuple[str, str]:
    """Create an empty cart and return its internal ID and raw credential."""
    cart_id, secret = uuid4().hex, new_secret()
    await database.execute(insert(anonymous_cart).values(
        id=cart_id, credential_hash=_credential_hash(secret),
        last_seen_at=int(time()),
    ))
    return cart_id, secret


def _require_same_origin(request: Request) -> None:
    fetch_site = request.headers.getlist("sec-fetch-site")
    origins = request.headers.getlist("origin")
    expected = [str(request.base_url).rstrip("/")]
    safe_read = request.method == "GET"
    if (
        (fetch_site and fetch_site != ["same-origin"]
         and not (safe_read and fetch_site == ["none"]))
        or (origins != expected and (origins or not safe_read))
    ):
        raise ApiError(
            403, code="invalid_origin",
            message="Cart requests must come from this storefront.",
        )


async def _refresh_cart(
    request: Request, response: Response, database: AsyncSession,
) -> str | None:
    settings = _cart_settings()
    now = int(time())
    secret = request.cookies.get(CART_COOKIE)
    if secret is None or not is_secret(secret):
        return None
    last_seen = anonymous_cart.c.last_seen_at
    cart_id = (await database.execute(
        update(anonymous_cart).where(
            anonymous_cart.c.credential_hash == _credential_hash(secret),
            last_seen > now - settings.inactivity_seconds,
        ).values(last_seen_at=case(
            (last_seen < now, now), else_=last_seen,
        ))
        .returning(anonymous_cart.c.id)
    )).scalar_one_or_none()
    if cart_id is not None:
        _set_cart_cookie(response, secret)
    return cart_id


def _set_cart_cookie(response: Response, secret: str) -> None:
    settings = _cart_settings()
    response.set_cookie(
        key=CART_COOKIE, value=secret, secure=True, httponly=True,
        samesite="lax", path="/",
        max_age=min(
            settings.cookie_max_age_seconds, settings.inactivity_seconds,
        ),
    )
    response.headers["Cache-Control"] = "private, no-store"


async def bootstrap_cart(
    request: Request, response: Response, database: UnitOfWork,
) -> str:
    """Create a credential only during the explicit bootstrap operation."""
    _require_same_origin(request)
    cart_id = await _refresh_cart(request, response, database)
    if cart_id is None:
        cart_id, secret = await create_cart(database)
        _set_cart_cookie(response, secret)
    return cart_id


async def resolve_cart(
    request: Request, response: Response, database: UnitOfWork,
) -> str:
    """Require an established credential before reading or writing a cart."""
    _require_same_origin(request)
    cart_id = await _refresh_cart(request, response, database)
    if cart_id is None:
        raise ApiError(
            409, code="cart_bootstrap_required",
            message="Start a browser cart before continuing.",
        )
    return cart_id


CartId = Annotated[str, Depends(resolve_cart)]
