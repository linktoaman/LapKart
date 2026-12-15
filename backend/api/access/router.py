"""Expose shopper and staff access flows without revealing credentials."""

from base64 import b64encode
from collections.abc import Awaitable, Callable
from hashlib import sha256
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Form, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException
from starlette.responses import HTMLResponse, RedirectResponse, Response

from api.access import service
from api.access.config import AccessSettings
from api.access.guards import (
    SESSION_COOKIE,
    OptionalIdentity,
    require_session_csrf,
    staff_entitlement_version,
)
from api.access.providers import (
    InvalidAssertion,
    ProviderUnavailable,
)
from api.db import UnitOfWork
from api.errors import ApiError, ErrorEnvelope

_LINK_PATH = "/api/v1/access/shopper/link"
_REDEEM_PATH = "/api/v1/access/shopper/redeem"
_CALLBACK_PATH = "/api/v1/access/admin/callback"
_STAFF_BROWSER_PATHS = {_CALLBACK_PATH, "/api/v1/access/admin/sign-in"}
_FLOW_COOKIE = "__Host-lapkart-federation"


def _accepts_html(request: Request) -> bool:
    return any(
        item.partition(";")[0].strip().lower() == "text/html"
        for item in request.headers.get("accept", "").split(",")
    )


def staff_browser_error_response(
    request: Request, status_code: int
) -> RedirectResponse | None:
    """Return staff browser failures to entry without exposing details."""
    if (
        request.method != "GET"
        or request.url.path not in _STAFF_BROWSER_PATHS
        or not _accepts_html(request)
    ):
        return None
    reason = "unavailable" if status_code >= 500 else "denied"
    response = RedirectResponse(
        f"/admin/sign-in?error={reason}", status_code=303
    )
    _clear_cookie(response, _FLOW_COOKIE)
    return response


class AccessRoute(APIRoute):
    """Return staff browser failures to the entry page, not a JSON screen."""

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        """Keep API error responses unchanged for non-browser callers."""
        handle = super().get_route_handler()

        async def handle_access(request: Request) -> Response:
            try:
                return await handle(request)
            except (HTTPException, RequestValidationError) as exc:
                status_code = (
                    exc.status_code if isinstance(exc, HTTPException) else 422
                )
                response = staff_browser_error_response(request, status_code)
                if response is None:
                    raise
                return response

        return handle_access


router = APIRouter(
    prefix="/access", tags=["access"], route_class=AccessRoute
)


def _redirect_to(destination: str) -> dict:
    return {
        "description": "See Other",
        "headers": {
            "Location": {
                "description": destination,
                "schema": {"type": "string", "format": "uri-reference"},
            },
        },
    }

_LANDING_SCRIPT = """
const credential = window.location.hash.slice(1);
window.history.replaceState(null, '', window.location.pathname);
if (/^[A-Za-z0-9_-]{43}$/.test(credential)) {
    document.querySelector('input').value = credential;
    document.querySelector('button').disabled = false;
} else {
    document.querySelector('#instructions').textContent =
        'Open a fresh sign-in link from your email to continue.';
}
"""
_LANDING_HASH = b64encode(sha256(_LANDING_SCRIPT.encode()).digest()).decode()
_LANDING_PAGE = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Continue to LapKart</title></head><body><main>
<h1>Continue to LapKart</h1>
<p id="instructions">Select Continue to sign in with your invitation.</p>
<noscript>JavaScript is required to open this sign-in link.</noscript>
<form method="post" action="{_REDEEM_PATH}">
<input type="hidden" name="credential" autocomplete="off">
<button type="submit" disabled>Continue</button>
</form><script>{_LANDING_SCRIPT}</script></main></body></html>"""


class LinkRequest(BaseModel):
    """Accept an address without disclosing roster eligibility."""

    email: str = Field(max_length=254)


class LinkAcknowledgment(BaseModel):
    """Acknowledge eligible and ineligible requests identically."""

    message: Literal["If eligible, you will receive a sign-in link."] = (
        "If eligible, you will receive a sign-in link."
    )


class SessionBootstrap(BaseModel):
    """Expose the role and forgery token, not the underlying identity."""

    role: service.Role | None = None
    csrf_token: str | None = None


def _set_cookie(response: Response, name: str, value: str, ttl: int) -> None:
    response.set_cookie(
        name, value, max_age=ttl, path="/", secure=True, httponly=True,
        samesite="lax",
    )


def _clear_cookie(response: Response, name: str) -> None:
    response.delete_cookie(
        name, path="/", secure=True, httponly=True, samesite="lax"
    )


def _admin_provider_url(url: str) -> str:
    if "\\" in url or any(ord(character) <= 32 for character in url):
        raise ApiError(503)
    try:
        target = urlsplit(url)
        if (
            target.scheme == "https"
            and target.hostname
            and target.username is None
            and target.password is None
            and not target.fragment
        ):
            return url
    except ValueError:
        raise ApiError(503) from None
    raise ApiError(503)


async def _sign_in(
    request: Request, database: UnitOfWork, identity: service.Identity
) -> RedirectResponse:
    settings: AccessSettings = request.app.state.access_settings
    ttl = settings.session_ttl_seconds
    secret = await service.create_session(
        database, identity, request.cookies.get(SESSION_COOKIE), ttl
    )
    destination = "/admin" if identity.role == "admin" else "/"
    response = RedirectResponse(destination, status_code=303)
    _set_cookie(response, SESSION_COOKIE, secret, ttl)
    return response


@router.post(
    "/shopper/link", response_model=LinkAcknowledgment, status_code=202
)
async def request_link(
    payload: LinkRequest, request: Request, database: UnitOfWork,
) -> LinkAcknowledgment:
    """Queue eligible links in the same transaction as their verifiers."""
    settings: AccessSettings = request.app.state.access_settings
    cipher = request.app.state.access_delivery_cipher
    if settings.origin is not None and cipher is not None:
        await service.issue_link(
            database, payload.email, settings.link_ttl_seconds,
            link_base=settings.origin + _LINK_PATH, cipher=cipher,
        )
    return LinkAcknowledgment()


@router.get(
    "/shopper/link", response_class=HTMLResponse,
    responses={303: _redirect_to("Same-origin shopper confirmation.")},
)
async def link_landing(request: Request) -> Response:
    """Render a deliberate confirmation without reading the credential."""
    if _accepts_html(request):
        return RedirectResponse(
            "/sign-in/link", status_code=303, headers={"Vary": "Accept"}
        )
    return HTMLResponse(
        _LANDING_PAGE,
        headers={
            "Referrer-Policy": "origin",
            "Vary": "Accept",
            "Content-Security-Policy": (
                f"default-src 'none'; script-src 'sha256-{_LANDING_HASH}'; "
                "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
            ),
        },
    )


@router.post(
    "/shopper/redeem", status_code=303, response_class=RedirectResponse,
    responses={
        303: _redirect_to("Same-origin shopper Home (/)."),
        401: {"model": ErrorEnvelope, "description": "Link is not usable."},
        403: {"model": ErrorEnvelope, "description": "Origin not allowed."},
        422: {"model": ErrorEnvelope, "description": "Invalid form input."},
    },
)
async def redeem_shopper_link(
    request: Request, database: UnitOfWork,
    credential: Annotated[str, Form(max_length=43)],
) -> RedirectResponse:
    """Verify the same-origin form and atomically consume its credential."""
    settings: AccessSettings = request.app.state.access_settings
    if (
        settings.origin is None
        or request.headers.get("Origin") != settings.origin
    ):
        raise ApiError(403)
    if not service.is_secret(credential):
        raise ApiError(401)
    shopper_id = await service.redeem_link(database, credential)
    if shopper_id is None:
        raise ApiError(401)
    return await _sign_in(
        request, database, service.Identity("shopper", shopper_id=shopper_id)
    )


_FEDERATION_UNAVAILABLE = {
    "model": ErrorEnvelope, "description": "Federation is unavailable.",
}


@router.get(
    "/admin/sign-in", status_code=303, response_class=RedirectResponse,
    responses={
        303: _redirect_to("Approved HTTPS federation authorization URL."),
        503: _FEDERATION_UNAVAILABLE,
    },
)
async def start_admin_sign_in(
    request: Request, database: UnitOfWork
) -> RedirectResponse:
    """Start an expiring, browser-bound federation code flow."""
    settings: AccessSettings = request.app.state.access_settings
    provider = request.app.state.access_providers.staff_federation
    if settings.origin is None or provider is None:
        raise ApiError(503)
    state = service.new_secret()
    browser = service.new_secret()
    nonce, _, challenge = service.federation_proof(browser, state)
    try:
        url = await provider.authorization_url(
            redirect_uri=settings.origin + _CALLBACK_PATH, state=state,
            nonce=nonce, code_challenge=challenge,
        )
    except ProviderUnavailable:
        raise ApiError(503) from None
    ttl = settings.federation_ttl_seconds
    response = RedirectResponse(_admin_provider_url(url), status_code=303)
    await service.save_federation_flow(database, state, browser, ttl)
    _set_cookie(response, _FLOW_COOKIE, browser, ttl)
    return response


@router.get(
    "/admin/callback", status_code=303, response_class=RedirectResponse,
    responses={
        303: _redirect_to("Same-origin staff Home (/admin)."),
        401: {"model": ErrorEnvelope, "description": "Invalid proof."},
        403: {"model": ErrorEnvelope, "description": "MFA or access denied."},
        422: {"model": ErrorEnvelope, "description": "Invalid query input."},
        503: _FEDERATION_UNAVAILABLE,
    },
)
async def admin_callback(
    request: Request, database: UnitOfWork,
    code: Annotated[str | None, Query(min_length=1, max_length=4096)] = None,
    state: Annotated[str | None, Query(max_length=43)] = None,
) -> RedirectResponse:
    """Require a verified assertion, MFA, and current staff entitlement."""
    settings: AccessSettings = request.app.state.access_settings
    provider = request.app.state.access_providers.staff_federation
    if settings.origin is None or provider is None:
        raise ApiError(503)
    browser = request.cookies.get(_FLOW_COOKIE)
    if (
        state is None or not service.is_secret(state)
        or browser is None or not service.is_secret(browser)
    ):
        raise ApiError(401)
    async with request.app.state.session_factory.begin() as proof_database:
        spent = await service.consume_federation_flow(
            proof_database, state, browser
        )
    if not spent or code is None or "error" in request.query_params:
        raise ApiError(401)
    if any(
        len(request.query_params.getlist(key)) != 1
        for key in ("state", "code")
    ):
        raise ApiError(401)
    nonce, verifier, _ = service.federation_proof(browser, state)
    try:
        assertion = await provider.verify_callback(
            code=code, redirect_uri=settings.origin + _CALLBACK_PATH,
            code_verifier=verifier, nonce=nonce,
        )
    except InvalidAssertion:
        raise ApiError(401) from None
    except ProviderUnavailable:
        raise ApiError(503) from None
    if assertion.nonce != nonce or not 0 < len(assertion.subject) <= 512:
        raise ApiError(401)
    if assertion.mfa_verified is not True:
        raise ApiError(403)
    version = await staff_entitlement_version(request, assertion.subject)
    if version is None:
        raise ApiError(403)
    response = await _sign_in(
        request, database,
        service.Identity(
            "admin", staff_subject=assertion.subject, staff_version=version
        ),
    )
    _clear_cookie(response, _FLOW_COOKIE)
    return response


@router.post(
    "/sign-out", status_code=204, response_class=Response,
    responses={
        403: {"model": ErrorEnvelope, "description": "Invalid CSRF token."},
    },
)
async def sign_out(request: Request, database: UnitOfWork) -> Response:
    """End the server session even if the staff provider is unavailable."""
    secret = request.cookies.get(SESSION_COOKIE)
    response = Response(status_code=204)
    if secret is None or not service.is_secret(secret):
        return response
    require_session_csrf(request, secret)
    await service.revoke_session(database, secret)
    _clear_cookie(response, SESSION_COOKIE)
    _clear_cookie(response, _FLOW_COOKIE)
    return response


@router.get("/session", response_model=SessionBootstrap)
async def session_bootstrap(
    request: Request, identity: OptionalIdentity
) -> SessionBootstrap:
    """Read the browser's role and session-bound CSRF token, if signed in."""
    if identity is None:
        return SessionBootstrap()
    return SessionBootstrap(
        role=identity.role,
        csrf_token=service.csrf_token(request.cookies[SESSION_COOKIE]),
    )
