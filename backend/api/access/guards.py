"""Keep unmigrated route dependencies fail-closed during access retirement."""

from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import Depends

from api.errors import ApiError

SESSION_COOKIE = "__Host-lapkart-session"


@dataclass(frozen=True)
class Identity:
    """Retain the identity type used by unmigrated route signatures."""

    role: Literal["shopper", "admin"]
    shopper_id: str | None = None
    staff_subject: str | None = None
    staff_version: str | None = None


async def optional_identity() -> Identity | None:
    """Ignore former credentials; there is no runtime identity source."""
    return None


OptionalIdentity = Annotated[Identity | None, Depends(optional_identity)]


async def require_listing(identity: OptionalIdentity) -> Identity:
    """Deny unmigrated listing reads unless a dependency is overridden."""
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
    """Keep the legacy admin role check for unmigrated callers."""
    if identity.role != "admin":
        raise ApiError(403)
    return identity


ShopperIdentity = Annotated[Identity, Depends(require_shopper)]
AdminIdentity = Annotated[Identity, Depends(require_admin)]
