"""Cover rule boundaries and the public catalog read contracts."""

from collections.abc import AsyncIterator
from unittest import TestCase

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import insert, update

from api.catalog.models import product
from api.catalog.schemas import ProductSpecs
from api.compatibility.rules import (
    Check,
    Rule,
    evaluate_rule,
    get_approved_rules,
)
from api.config import Settings
from api.db import Base
from api.main import create_app

_FIT = Rule(
    version="synthetic-v2",
    reason="Fits the accessory's stated limits and capability requirements.",
    checks=tuple(Check),
)
_LAPTOP = ProductSpecs(
    width_mm=300, depth_mm=200, thickness_mm=20, screen_inches=14,
    capabilities=["USB-C", " usb4 "],
)
_ACCESSORY = ProductSpecs(
    max_width_mm=300, max_depth_mm=200, max_thickness_mm=20,
    max_screen_inches=14, required_capabilities=[" USB4"],
)
CatalogClient = tuple[FastAPI, AsyncClient]


@pytest.mark.parametrize("check", tuple(Check))
def test_missing_operands_suppress_matches(check: Check) -> None:
    """42f09a8c93a44f84aba246897afac379 TASK-003 AC-004.

    A missing operand on either side blocks an otherwise passing rule.
    """
    laptop_key, accessory_key = check.value
    missing_laptop = _LAPTOP.model_copy(update={laptop_key: None})
    missing_accessory = _ACCESSORY.model_copy(update={accessory_key: None})

    TestCase().assertFalse(evaluate_rule(_FIT, missing_laptop, _ACCESSORY))
    TestCase().assertFalse(evaluate_rule(_FIT, _LAPTOP, missing_accessory))


@pytest.mark.parametrize("difference", (0, 0.01), ids=("at-limit", "below"))
def test_dimensions_fit_and_required_capability_is_supported(
    difference: float,
) -> None:
    """42f09a8c93a44f84aba246897afac379 TASK-003 AC-004.

    Accept inclusive limits and normalized, explicitly supported tokens.
    """
    laptop = _LAPTOP.model_copy(update={
        "width_mm": 300 - difference,
        "depth_mm": 200 - difference,
        "thickness_mm": 20 - difference,
        "screen_inches": 14 - difference,
    })
    TestCase().assertTrue(evaluate_rule(_FIT, laptop, _ACCESSORY))


@pytest.mark.parametrize("check", (
    Check.WIDTH, Check.DEPTH, Check.THICKNESS, Check.SCREEN,
))
def test_dimensions_just_over_limit_fail(check: Check) -> None:
    """42f09a8c93a44f84aba246897afac379 TASK-003 AC-004.

    Reject a complete input that exceeds any one maximum.
    """
    laptop_key, _ = check.value
    too_large = _LAPTOP.model_copy(update={
        laptop_key: getattr(_LAPTOP, laptop_key) + 0.01,
    })

    TestCase().assertFalse(evaluate_rule(_FIT, too_large, _ACCESSORY))


@pytest.mark.parametrize("capabilities", ([], ["USB-C"], ["USB40"]))
def test_protocol_requires_exact_support(capabilities: list[str]) -> None:
    """42f09a8c93a44f84aba246897afac379 TASK-003 AC-004.

    Reject known lists without the protocol, including empty lists.
    """
    laptop = _LAPTOP.model_copy(update={"capabilities": capabilities})
    TestCase().assertFalse(evaluate_rule(_FIT, laptop, _ACCESSORY))


def test_only_the_selected_checks_are_required() -> None:
    """Verify a screen-only rule does not require width or capabilities."""
    screen = Rule("synthetic-v1", "Fits the screen.", (Check.SCREEN,))
    TestCase().assertTrue(evaluate_rule(
        screen, ProductSpecs(screen_inches=14),
        ProductSpecs(max_screen_inches=14),
    ))


@pytest_asyncio.fixture
async def catalog_client() -> AsyncIterator[CatalogClient]:
    """Build a small catalog and provide a fresh, unauthenticated client."""
    app = create_app(Settings(database_url=SecretStr("sqlite://")))
    try:
        async with app.router.lifespan_context(app):
            async with app.state.session_factory.begin() as database:
                connection = await database.connection()
                await connection.run_sync(Base.metadata.create_all)
                for item_id, kind, published, memory, price in (
                    ("first", "laptop", True, None, 500),
                    ("second", "laptop", True, 16, 700),
                    ("third", "laptop", True, 32, 900),
                    ("hidden", "laptop", False, 8, 400),
                    ("case", "accessory", True, None, 100),
                ):
                    await database.execute(insert(product).values(
                        id=item_id, name=item_id, type=kind,
                        published=published, ram_gb=memory, price_minor=price,
                        currency="USD", category="SYNTHETIC", width_mm=300,
                        max_width_mm=300,
                    ))
            async with AsyncClient(
                transport=ASGITransport(app=app),
                base_url="https://testserver",
            ) as client:
                yield app, client
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
@pytest.mark.parametrize("ids", (
    ["first", "second"], ["third", "first", "second"],
))
async def test_compare_aligns_published_products(
    catalog_client: CatalogClient, ids: list[str],
) -> None:
    """f5624adb5718425c9678aa395e87cdfb TASK-001 AC-001.

    Align prices and unavailable specs in selection order without a session.
    """
    _, client = catalog_client
    response = await client.get("/api/v1/compare", params={"ids": ids})
    check = TestCase()
    check.assertEqual(response.status_code, 200)
    body = response.json()
    check.assertEqual([item["id"] for item in body["products"]], ids)
    rows = {row["key"]: row for row in body["rows"]}
    check.assertEqual(body["rows"][0]["key"], "price_minor")
    prices = {"first": 500, "second": 700, "third": 900}
    memory = {"first": None, "second": 16, "third": 32}
    check.assertEqual(
        rows["price_minor"]["values"], [prices[item] for item in ids],
    )
    check.assertEqual(
        rows["ram_gb"]["values"], [memory[item] for item in ids],
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("query", "status"), (
    ("", 422),
    ("ids=first", 422),
    ("ids=first&ids=first", 422),
    ("ids=first&ids=second&ids=third&ids=hidden", 422),
    ("ids=first&ids=not%20an%20id", 422),
    ("ids=first&ids=unknown", 404),
    ("ids=first&ids=case", 404),
    ("ids=first&ids=hidden", 404),
))
async def test_compare_rejects_invalid_selections(
    catalog_client: CatalogClient, query: str, status: int,
) -> None:
    """f5624adb5718425c9678aa395e87cdfb TASK-001 AC-001.

    Keep selection validation active without a session.
    """
    _, client = catalog_client
    response = await client.get(f"/api/v1/compare?{query}")
    TestCase().assertEqual(response.status_code, status)


@pytest.mark.asyncio
async def test_compatibility_uses_approved_rules_and_current_specs(
    catalog_client: CatalogClient,
) -> None:
    """f5624adb5718425c9678aa395e87cdfb TASK-001 AC-001.

    Return an approved reason without a session only while specs match.
    """
    app, client = catalog_client
    url = "/api/v1/products/first/compatible-accessories"
    reason = "Within the accessory width limit."
    check = TestCase()

    async def approved_rules() -> dict[str, Rule]:
        return {"synthetic": Rule("synthetic-v3", reason, (Check.WIDTH,))}

    response = await client.get(url)
    check.assertEqual(response.status_code, 200)
    check.assertEqual(response.json(), [])

    app.dependency_overrides[get_approved_rules] = approved_rules
    response = await client.get(url)
    check.assertEqual(response.status_code, 200)
    matches = [
        {"id": "case", "reason": reason, "rule_version": "synthetic-v3"},
    ]
    check.assertEqual(response.json(), matches)

    for product_id, changes, expected in (
        ("first", {"width_mm": None}, []),
        ("first", {"width_mm": 300}, matches),
        ("case", {"max_width_mm": None}, []),
        ("case", {"max_width_mm": 300}, matches),
        ("case", {"published": False}, []),
    ):
        async with app.state.session_factory.begin() as database:
            await database.execute(
                update(product).where(product.c.id == product_id).values(
                    **changes,
                ),
            )
        response = await client.get(url)
        check.assertEqual(response.status_code, 200)
        check.assertEqual(response.json(), expected)
