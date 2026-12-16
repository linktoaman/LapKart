"""Run the real API with synthetic storefront data and no identity system."""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from os import environ

from fastapi import FastAPI

from admin_operations_seed import UPLOAD_POLICY, approved_rules
from api.compatibility.rules import get_approved_rules
from api.main import create_app
from pilot_access_seed import seed_pilot_access
from storefront_seed import seed_storefront

environ.setdefault("MEDIA_UPLOAD_POLICY", json.dumps(UPLOAD_POLICY))
app = create_app()
app.dependency_overrides[get_approved_rules] = approved_rules
app_lifespan = app.router.lifespan_context


@asynccontextmanager
async def seeded_lifespan(application: FastAPI) -> AsyncIterator[None]:
    """Seed the migrated fixture database without granting browser identities."""
    async with app_lifespan(application):
        async with application.state.session_factory.begin() as database:
            await seed_storefront(database)
            await seed_pilot_access(database)
        yield


app.router.lifespan_context = seeded_lifespan
