"""Keep PostgreSQL-only checkout cases opt-in for local test runs."""

import os

collect_ignore = []
if not any(
    os.getenv(variable, "").strip()
    for variable in ("CHECKOUT_TEST_POSTGRES_URL", "ACCESS_TEST_POSTGRES_URL")
):
    collect_ignore.append("test_checkout_postgres.py")
