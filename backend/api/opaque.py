"""Generate and validate opaque API references."""

import re
from secrets import token_urlsafe

_SECRET_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")


def new_secret() -> str:
    """Generate a URL-safe reference with 256 bits of entropy."""
    return token_urlsafe(32)


def is_secret(value: str | None) -> bool:
    """Check the format before computing or comparing a verifier."""
    return value is not None and _SECRET_PATTERN.fullmatch(value) is not None
