"""Provide request-scoped role and request-forgery dependencies."""

from typing import Annotated

from fastapi import Depends, Request

from api.access import service
from api.access.providers import ProviderUnavailable, StaffEntitlement
from api.access.service import Identity
from api.errors import ApiError

SESSION_COOKIE = "__Host-lapkart-session"
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def require_session_csrf(request: Request, secret: str) -> None:
    """Reject cookie-authenticated mutations without the session token."""
    if request.method not in _SAFE_METHODS and not service.csrf_matches(
        secret, request.headers.get("X-CSRF-Token")
    ):
        raise ApiError(403)


async def staff_entitlement_version(
    request: Request, subject: str
) -> str | None:
    """Return the authoritative version, or deny unverified access."""
    provider = request.app.state.access_providers.staff_federation
    if provider is None:
        raise ApiError(503)
    try:
        entitlement = await provider.admin_entitlement(subject)
    except ProviderUnavailable:
        raise ApiError(503) from None
    if entitlement is None:
        return None
    if not (
        isinstance(entitlement, StaffEntitlement)
        and isinstance(entitlement.version, str)
        and 0 < len(entitlement.version) <= 128
        and entitlement.version.isprintable()
    ):
        raise ApiError(503)
    return entitlement.version


async def optional_identity(request: Request) -> Identity | None:
    """Verify the server session and its current authoritative entitlement."""
    secret = request.cookies.get(SESSION_COOKIE)
    if secret is None or not service.is_secret(secret):
        return None
    require_session_csrf(request, secret)
    async with request.app.state.session_factory() as database:
        identity = await service.find_session(database, secret)
    if (
        identity is not None and identity.staff_subject is not None
        and (
            identity.staff_version is None
            or identity.staff_version != await staff_entitlement_version(
                request, identity.staff_subject
            )
        )
    ):
        async with request.app.state.session_factory.begin() as database:
            await service.revoke_session(database, secret)
        return None
    return identity


OptionalIdentity = Annotated[Identity | None, Depends(optional_identity)]


async def require_listing(identity: OptionalIdentity) -> Identity:
    """Require active pilot access for shared protected listing reads."""
    if identity is None:
        raise ApiError(401)
    return identity


ListingIdentity = Annotated[Identity, Depends(require_listing)]


async def require_shopper(identity: ListingIdentity) -> Identity:
    """Require a shopper identity for shopper-owned operations."""
    if identity.role != "shopper":
        raise ApiError(403)
    return identity


async def require_admin(identity: ListingIdentity) -> Identity:
    """Require a currently entitled workforce identity for admin actions."""
    if identity.role != "admin":
        raise ApiError(403)
    return identity


ShopperIdentity = Annotated[Identity, Depends(require_shopper)]
AdminIdentity = Annotated[Identity, Depends(require_admin)]
