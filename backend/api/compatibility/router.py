"""Expose pilot-only comparison and verified recommendation endpoints."""

from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from api.access.guards import ListingIdentity
from api.catalog.schemas import CatalogId
from api.compatibility import service
from api.compatibility.rules import Rule, get_approved_rules
from api.compatibility.service import Comparison, VerifiedAccessory
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope

router = APIRouter(tags=["compatibility"])
ApprovedRules = Annotated[Mapping[str, Rule], Depends(get_approved_rules)]


@router.get(
    "/compare",
    response_model=Comparison,
    summary="Compare two or three published laptops",
    responses={
        401: {"model": ErrorEnvelope, "description": "Session required"},
        404: {"model": ErrorEnvelope, "description": "Laptop unavailable"},
        422: {"model": ErrorEnvelope, "description": "Invalid selection"},
    },
)
async def compare(
    _identity: ListingIdentity,
    database: UnitOfWork,
    ids: Annotated[list[CatalogId], Query(min_length=2, max_length=3)],
) -> Comparison:
    """Return products and rows in the order of repeated ids parameters."""
    if len(set(ids)) != len(ids):
        raise ApiError(422)
    comparison = await service.compare(database, ids)
    if comparison is None:
        raise ApiError(404)
    return comparison


@router.get(
    "/products/{id}/compatible-accessories",
    response_model=list[VerifiedAccessory],
    summary="List verified accessories for a published laptop",
    responses={
        401: {"model": ErrorEnvelope, "description": "Session required"},
        404: {"model": ErrorEnvelope, "description": "Laptop unavailable"},
    },
)
async def compatible_accessories(
    id: CatalogId,
    _identity: ListingIdentity,
    database: UnitOfWork,
    rules: ApprovedRules,
) -> list[VerifiedAccessory]:
    """Return only accessories that pass the active approved rule."""
    matches = await service.compatible_accessories(database, id, rules)
    if matches is None:
        raise ApiError(404)
    return matches
