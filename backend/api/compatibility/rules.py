"""Evaluate individually approved, versioned accessory category rules."""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import Enum
from types import MappingProxyType

from api.catalog.models import normalize_search
from api.catalog.schemas import ProductSpecs


class Check(Enum):
    """Map each supported check to typed laptop and accessory inputs."""

    WIDTH = ("width_mm", "max_width_mm")
    DEPTH = ("depth_mm", "max_depth_mm")
    THICKNESS = ("thickness_mm", "max_thickness_mm")
    SCREEN = ("screen_inches", "max_screen_inches")
    CAPABILITIES = ("capabilities", "required_capabilities")


@dataclass(frozen=True, slots=True)
class Rule:
    """Describe the active reviewed version and its conjunctive checks."""

    version: str
    reason: str
    checks: tuple[Check, ...]

    def __post_init__(self) -> None:
        """Require a version, a user-facing reason, and actual checks."""
        if not (self.version.strip() and self.reason.strip() and self.checks):
            raise ValueError("A rule requires a version, reason, and checks.")


_APPROVED_RULES: Mapping[str, Rule] = MappingProxyType({})


async def get_approved_rules() -> Mapping[str, Rule]:
    """Return released rules keyed by normalized accessory category.

    Retailer review and publication must precede adding an active version.
    No prototype or synthetic test rule belongs in this registry.
    """
    return _APPROVED_RULES


def _capabilities_match(available: list[str], required: list[str]) -> bool:
    supported_tokens = {normalize_search(item) for item in available}
    required_tokens = {normalize_search(item) for item in required}
    return bool(required_tokens) and "" not in required_tokens and (
        required_tokens <= supported_tokens
    )


def evaluate_rule(
    rule: Rule, laptop: ProductSpecs, accessory: ProductSpecs,
) -> bool:
    """Verify every check without inferring a missing or implied value."""
    operands = []
    for check in rule.checks:
        laptop_key, accessory_key = check.value
        actual = getattr(laptop, laptop_key)
        limit = getattr(accessory, accessory_key)
        operands.append((check, actual, limit))
    if any(actual is None or limit is None for _, actual, limit in operands):
        return False
    return all(
        _capabilities_match(actual, limit)
        if check is Check.CAPABILITIES else actual <= limit
        for check, actual, limit in operands
    )
