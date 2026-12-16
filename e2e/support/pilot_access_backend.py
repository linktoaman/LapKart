import asyncio
import json
from base64 import urlsafe_b64encode
from contextlib import asynccontextmanager, suppress
from hashlib import sha256
from os import environ
from pathlib import Path
from shutil import rmtree
from time import time
from urllib.parse import urlencode

from cryptography.fernet import Fernet
from fastapi import Form, HTTPException
from pydantic import SecretStr
from sqlalchemy import insert
from starlette.responses import HTMLResponse, RedirectResponse

from api.access.config import AccessSettings
from api.access.delivery import run_worker
from api.access.models import invite, shopper_link
from api.access.providers import (
    AccessProviders,
    InvalidAssertion,
    StaffEntitlement,
    VerifiedAssertion,
)
from api.access.service import new_secret
from api.compatibility.rules import get_approved_rules
from api.config import Settings
from api.main import create_app
from admin_operations_seed import SEED as ADMIN_SEED, UPLOAD_POLICY, approved_rules
from storefront_seed import seed_storefront


E2E_ROOT = Path(__file__).resolve().parents[1]
ACCESS_DIR = E2E_ROOT / '.tmp' / 'pilot-access'
INBOX = ACCESS_DIR / 'inbox'
SEEDED_LINKS = ACCESS_DIR / 'seeded-links'
RETAILER_PATH = '/api/__e2e__/retailer/verify'
SEED = json.loads(
    (E2E_ROOT / 'fixtures' / 'feat-001-pilot-access.seed.json').read_text()
)
records = set().union(*SEED['scenarios'].values())
staff_outcome, = (
    SEED['staff_federation_outcomes'][record]
    for record in SEED['scenarios']['FAC-003']
    if record in SEED['staff_federation_outcomes']
)
admin_outcome, = (
    ADMIN_SEED['staff_federation_outcomes'][record]
    for record in ADMIN_SEED['scenarios']['FAC-001']
    if record in ADMIN_SEED['staff_federation_outcomes']
)


class Mailbox:
    async def send_link(self, email: str, url: str) -> None:
        destination = INBOX / (sha256(email.encode()).hexdigest() + '.txt')
        pending = destination.with_suffix('.pending')
        pending.write_text(url)
        pending.replace(destination)


class Retailer:
    def __init__(self, outcome: dict) -> None:
        self.outcome = outcome
        self.pending: dict[str, tuple[str, str, str]] = {}
        self.verified: dict[str, tuple[tuple[str, str, str], dict]] = {}

    async def authorization_url(
        self, *, redirect_uri: str, state: str, nonce: str, code_challenge: str
    ) -> str:
        self.pending[state] = (redirect_uri, nonce, code_challenge)
        return f'{access_settings.origin}{RETAILER_PATH}?{urlencode({"state": state})}'

    async def verify_callback(
        self, *, code: str, redirect_uri: str, code_verifier: str, nonce: str
    ) -> VerifiedAssertion:
        challenge = urlsafe_b64encode(sha256(code_verifier.encode()).digest())
        proof = (redirect_uri, nonce, challenge.decode().rstrip('='))
        verified = self.verified.pop(code, None)
        if verified is None or verified[0] != proof:
            raise InvalidAssertion
        return VerifiedAssertion(nonce=nonce, **verified[1]['assertion'])

    async def admin_entitlement(self, subject: str) -> StaffEntitlement | None:
        for outcome in (self.outcome, admin_outcome):
            if subject == outcome['assertion']['subject']:
                return StaffEntitlement(**outcome['entitlement'])
        return None


settings = Settings()
access_settings = AccessSettings(delivery_key=SecretStr(Fernet.generate_key().decode()))
mailbox = Mailbox()
retailer = Retailer(staff_outcome)
environ.setdefault('MEDIA_UPLOAD_POLICY', json.dumps(UPLOAD_POLICY))
app = create_app(settings, access_settings=access_settings, access_providers=AccessProviders(mailbox, retailer))
app.dependency_overrides[get_approved_rules] = approved_rules
app_lifespan = app.router.lifespan_context


@asynccontextmanager
async def seeded_lifespan(application):
    if ACCESS_DIR.exists():
        rmtree(ACCESS_DIR)
    INBOX.mkdir(parents=True)
    SEEDED_LINKS.mkdir()
    async with app_lifespan(application):
        async with application.state.session_factory.begin() as database:
            await seed_storefront(database)
            for record, values in SEED['invites'].items():
                if record in records:
                    await database.execute(insert(invite).values(**values))
            for record, values in SEED['link_states'].items():
                if record not in records:
                    continue
                credential = new_secret()
                now = int(time())
                used = values['state'] == 'used'
                await database.execute(insert(shopper_link).values(
                    verifier_hash=sha256(credential.encode()).hexdigest(),
                    shopper_id=values['shopper_id'],
                    expires_at=now + 3600 if used else now - 1,
                    consumed_at=now if used else None,
                ))
                url = f'{access_settings.origin}/api/v1/access/shopper/link#{credential}'
                (SEEDED_LINKS / f'{record}.txt').write_text(url)
        worker = asyncio.create_task(run_worker(settings, access_settings, mailbox))
        try:
            yield
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker


app.router.lifespan_context = seeded_lifespan


@app.get(RETAILER_PATH, include_in_schema=False, response_class=HTMLResponse)
async def retailer_verification(state: str):
    if state not in retailer.pending:
        raise HTTPException(status_code=400)
    return f'''<!doctype html><title>Retailer identity verification</title>
        <h1>Retailer identity verification</h1>
        <form method="post">
            <input type="hidden" name="state" value="{state}">
            <button type="submit">Verify retailer identity</button>
            <button type="submit" name="profile" value="operations">Verify operations staff identity</button>
        </form>'''


@app.post(RETAILER_PATH, include_in_schema=False)
async def complete_verification(state: str = Form(), profile: str = Form('pilot')):
    flow = retailer.pending.pop(state, None)
    if flow is None:
        raise HTTPException(status_code=400)
    code = new_secret()
    retailer.verified[code] = (flow, admin_outcome if profile == 'operations' else staff_outcome)
    return RedirectResponse(f'{flow[0]}?{urlencode({"state": state, "code": code})}', status_code=303)
