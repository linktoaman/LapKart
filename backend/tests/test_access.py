"""Verify access behavior with local storage and isolated adapters."""

import json
import logging
from base64 import urlsafe_b64encode
from hashlib import sha256
from unittest import IsolatedAsyncioTestCase
from urllib.parse import parse_qs, urlencode, urlsplit

from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient, Response
from pydantic import SecretStr
from sqlalchemy import select, update

from api.access.config import AccessSettings
from api.access.delivery import deliver_next
from api.access.guards import SESSION_COOKIE, AdminIdentity, ShopperIdentity
from api.access.models import link_delivery_job, metadata, shopper_link
from api.access.providers import (
    AccessProviders,
    InvalidAssertion,
    ProviderUnavailable,
    StaffEntitlement,
    VerifiedAssertion,
)
from api.access.service import provision_invite, revoke_shopper
from api.config import Settings
from api.main import create_app

_ORIGIN = "https://pilot.example"
_ACCESS = "/api/v1/access"
_CALLBACK = _ACCESS + "/admin/callback"
_LINK = _ACCESS + "/shopper/link"
_REDEEM = _ACCESS + "/shopper/redeem"
_SESSION = _ACCESS + "/session"
_SIGN_OUT = _ACCESS + "/sign-out"


class _Delivery:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str]] = []
        self.available = True

    async def send_link(self, email: str, url: str) -> None:
        if not self.available:
            raise ProviderUnavailable
        self.messages.append((email, url))


class _Federation:
    def __init__(self) -> None:
        self.challenge = ""
        self.nonce = ""
        self.entitled = True
        self.version = 1
        self.mfa = True
        self.available = True

    async def authorization_url(
        self, *, redirect_uri: str, state: str, nonce: str, code_challenge: str
    ) -> str:
        self.challenge = code_challenge
        self.nonce = nonce
        query = urlencode({"state": state, "redirect_uri": redirect_uri})
        return f"https://identity.example/authorize?{query}"

    async def verify_callback(
        self, *, code: str, redirect_uri: str, code_verifier: str, nonce: str
    ) -> VerifiedAssertion:
        proof = sha256(code_verifier.encode("ascii")).digest()
        challenge = urlsafe_b64encode(proof).decode("ascii").rstrip("=")
        if (
            code != "approved-code"
            or redirect_uri != _ORIGIN + _CALLBACK
            or challenge != self.challenge
            or nonce != self.nonce
        ):
            raise InvalidAssertion
        return VerifiedAssertion("issuer:subject", self.nonce, self.mfa)

    def remove_access(self) -> None:
        self.version += 1
        self.entitled = False

    async def admin_entitlement(
        self, subject: str
    ) -> StaffEntitlement | None:
        if not self.available:
            raise ProviderUnavailable
        if self.entitled and subject == "issuer:subject":
            return StaffEntitlement(str(self.version))
        return None


class TestAccess(IsolatedAsyncioTestCase):
    """Exercise access routes independently of any retailer systems."""

    async def asyncSetUp(self) -> None:
        """Start an isolated app with an invite and protected probe routes."""
        self.delivery = _Delivery()
        self.federation = _Federation()
        key = Fernet.generate_key()
        self.cipher = Fernet(key)
        app = create_app(
            Settings(database_mode="local", database_url=SecretStr("sqlite://")),
            access_settings=AccessSettings(
                public_origin=_ORIGIN, delivery_key=SecretStr(key.decode())
            ),
            access_providers=AccessProviders(self.delivery, self.federation),
        )

        async def shopper(identity: ShopperIdentity) -> dict:
            return {"id": identity.shopper_id}

        async def staff(identity: AdminIdentity) -> dict:
            return {"role": identity.role}

        app.add_api_route("/api/v1/probe/shopper", shopper, methods=["GET"])
        app.add_api_route(
            "/api/v1/probe/staff", staff, methods=["GET", "POST"]
        )
        await self.enterAsyncContext(app.router.lifespan_context(app))
        self.session_factory = app.state.session_factory
        async with self.session_factory.begin() as database:
            connection = await database.connection()
            await connection.run_sync(metadata.create_all)
            self.shopper_id = await provision_invite(
                database, "invitee@example.com"
            )
        self.client = await self.enterAsyncContext(
            AsyncClient(transport=ASGITransport(app=app), base_url=_ORIGIN)
        )

    async def _request_link(self) -> str:
        response = await self.client.post(
            _LINK, json={"email": "Invitee@EXAMPLE.com"}
        )
        self.assertEqual(response.status_code, 202)
        self.assertTrue(await self._deliver_next())
        self.assertEqual(len(self.delivery.messages), 1)
        recipient, url = self.delivery.messages.pop()
        self.assertFalse(await self._deliver_next())
        self.assertEqual(recipient, "invitee@example.com")
        destination = urlsplit(url)
        self.assertEqual(destination.path, _LINK)
        self.assertEqual(destination.query, "")
        return destination.fragment

    async def _deliver_next(self) -> bool:
        return await deliver_next(
            self.session_factory, self.cipher, self.delivery
        )

    async def _redeem(
        self, credential: str, origin: str = _ORIGIN
    ) -> Response:
        return await self.client.post(
            _REDEEM, data={"credential": credential},
            headers={"Origin": origin},
        )

    async def _start_staff_flow(self) -> str:
        sign_in = await self.client.get(_ACCESS + "/admin/sign-in")
        self.assertEqual(sign_in.status_code, 303)
        query = urlsplit(sign_in.headers["location"]).query
        state = parse_qs(query)["state"][0]
        return f"{_CALLBACK}?state={state}&code=approved-code"

    async def test_uninvited_request_is_generic_and_queues_nothing(
        self,
    ) -> None:
        """Return the same acknowledgment without queuing uninvited mail."""
        uninvited = await self.client.post(
            _LINK, json={"email": "uninvited@example.com"}
        )
        self.assertEqual(uninvited.status_code, 202)
        self.assertFalse(await self._deliver_next())
        self.assertFalse(self.delivery.messages)
        async with self.session_factory() as database:
            self.assertIsNone(await database.scalar(select(shopper_link)))
            self.assertIsNone(await database.scalar(select(link_delivery_job)))

        invited = await self.client.post(
            _LINK, json={"email": "invitee@example.com"}
        )
        self.assertEqual(invited.status_code, uninvited.status_code)
        self.assertEqual(invited.json(), uninvited.json())
        self.assertTrue(await self._deliver_next())
        self.assertEqual(len(self.delivery.messages), 1)
        recipient = self.delivery.messages.pop()[0]
        self.assertEqual(recipient, "invitee@example.com")

    async def test_provider_recovers_from_expired_and_used_links(self) -> None:
        """Run fde170a01c1c40b1b40bfb368adfda85, TASK-004, AC-006.

        Recover from expired or used links with in-memory delivery only.
        """
        errors = []
        for reason in ("expired", "used"):
            with self.subTest(reason=reason):
                credential = await self._request_link()
                if reason == "expired":
                    async with self.session_factory.begin() as database:
                        await database.execute(
                            update(shopper_link)
                            .where(shopper_link.c.consumed_at.is_(None))
                            .values(expires_at=0)
                        )
                else:
                    first = await self._redeem(credential)
                    self.assertEqual(first.status_code, 303)
                    self.client.cookies.clear()

                rejected = await self._redeem(credential)
                self.assertEqual(rejected.status_code, 401)
                self.assertNotIn(SESSION_COOKIE, rejected.cookies)
                self.assertIsNone(
                    (await self.client.get(_SESSION)).json()["role"]
                )
                envelope = rejected.json()
                envelope.pop("correlation_id")
                errors.append(envelope)

                fresh = await self._request_link()
                self.assertFalse(fresh == credential, "Link was not fresh.")
                restored = await self._redeem(fresh)
                self.assertEqual(restored.status_code, 303)
                self.assertEqual(restored.headers["location"], "/")
                probe = await self.client.get("/api/v1/probe/shopper")
                self.assertEqual(probe.json(), {"id": self.shopper_id})
                self.client.cookies.clear()

        self.assertEqual(len(errors), 2)
        self.assertEqual(errors[0], errors[1])
        self.assertEqual(errors[0]["code"], "unauthenticated")

    async def test_fresh_links_keep_stable_shopper_id(self) -> None:
        # fde170a01c1c40b1b40bfb368adfda85 TASK-001 AC-001: Same shopper.
        """Redeem distinct links for one invite and preserve its identity."""
        first = await self._request_link()
        landing = await self.client.get(_LINK)
        self.assertEqual(landing.status_code, 200)
        self.assertEqual(landing.headers["cache-control"], "no-store")
        self.assertFalse(first in landing.text, "Landing exposed a link.")
        self.assertNotIn(SESSION_COOKIE, landing.cookies)
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])
        cross_origin = await self._redeem(first, "https://other.example")
        self.assertEqual(cross_origin.status_code, 403)
        self.assertNotIn(SESSION_COOKIE, cross_origin.cookies)
        first_sign_in = await self._redeem(first)
        self.assertEqual(first_sign_in.status_code, 303)
        self.assertEqual(first_sign_in.headers["location"], "/")
        first_session = self.client.cookies[SESSION_COOKIE]
        self.assertEqual((await self._redeem(first)).status_code, 401)

        second = await self._request_link()
        self.assertFalse(first == second, "Links reused a credential.")
        response = await self.client.get("/api/v1/probe/shopper")
        self.assertEqual(response.json(), {"id": self.shopper_id})
        self.assertEqual((await self._redeem(second)).status_code, 303)
        response = await self.client.get("/api/v1/probe/shopper")
        self.assertEqual(response.json(), {"id": self.shopper_id})
        self.assertFalse(
            self.client.cookies[SESSION_COOKIE] == first_session,
            "The session credential did not rotate.",
        )
        self.client.cookies.set(SESSION_COOKIE, first_session)
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])

    async def test_guarded_routes_reject_wrong_roles_and_forged_posts(
        self,
    ) -> None:
        """Enforce both role boundaries and session-bound forgery tokens."""
        staff_path = "/api/v1/probe/staff"
        shopper_path = "/api/v1/probe/shopper"
        credential = await self._request_link()
        self.assertEqual((await self._redeem(credential)).status_code, 303)
        self.assertEqual((await self.client.get(staff_path)).status_code, 403)
        shopper = (await self.client.get(_SESSION)).json()

        callback = await self._start_staff_flow()
        self.assertEqual((await self.client.get(callback)).status_code, 303)
        self.assertEqual((await self.client.get(shopper_path)).status_code, 403)
        for headers in ({}, {"X-CSRF-Token": shopper["csrf_token"]}):
            rejected = await self.client.post(staff_path, headers=headers)
            self.assertEqual(rejected.status_code, 403)
        staff = (await self.client.get(_SESSION)).json()
        approved = await self.client.post(
            staff_path, headers={"X-CSRF-Token": staff["csrf_token"]}
        )
        self.assertEqual(approved.status_code, 200)
        self.assertEqual(approved.json(), {"role": "admin"})

    async def test_access_logs_omit_request_and_session_credentials(
        self,
    ) -> None:
        """Check safe telemetry for real routes using synthetic secrets."""
        logger = "uvicorn.error.lapkart"
        with self.assertLogs(logger, level="INFO") as logs:
            credential = await self._request_link()
            rejected = await self._redeem(credential, "https://other.example")
            signed_in = await self._redeem(credential)
            cookie = self.client.cookies.get(SESSION_COOKIE)
            bootstrap = await self.client.get(_SESSION)
            csrf = bootstrap.json()["csrf_token"]
            signed_out = await self.client.post(
                _SIGN_OUT, headers={"X-CSRF-Token": csrf}
            )
            callback_url = await self._start_staff_flow()
            callback = await self.client.get(callback_url)

        self.assertEqual(rejected.status_code, 403)
        self.assertEqual(signed_in.status_code, 303)
        self.assertEqual(bootstrap.status_code, 200)
        self.assertEqual(signed_out.status_code, 204)
        self.assertEqual(callback.status_code, 303)
        self.assertIsNotNone(cookie)
        self.assertTrue(csrf)
        callback_query = parse_qs(urlsplit(callback_url).query)
        records = [json.loads(record.getMessage()) for record in logs.records]
        for response, route, result in (
            (rejected, _REDEEM, "4xx"),
            (signed_in, _REDEEM, "3xx"),
            (bootstrap, _SESSION, "2xx"),
            (signed_out, _SIGN_OUT, "2xx"),
            (callback, _CALLBACK, "3xx"),
        ):
            matching = [
                record for record in records
                if record["correlation_id"]
                == response.headers["X-Correlation-ID"]
            ]
            self.assertEqual(len(matching), 1)
            self.assertIn(
                matching[0]["route"], (route, route.removeprefix("/api/v1"))
            )
            self.assertEqual(matching[0]["result_class"], result)
        serialized = "\n".join(logs.output)
        self.assertFalse(any(value in serialized for value in (
            "invitee@example.com", credential, cookie, csrf,
            callback_query["state"][0], callback_query["code"][0],
        )), "Telemetry exposed access data.")
        self.assertTrue(logging.getLogger("uvicorn.access").disabled)

    async def test_staff_sign_in_and_sign_out(self) -> None:
        # fde170a01c1c40b1b40bfb368adfda85 TASK-001 AC-002: Admin/logout.
        """Verify admin proof and confirm logout invalidates the old cookie."""
        callback_url = await self._start_staff_flow()
        callback = await self.client.get(callback_url)
        self.assertEqual(callback.status_code, 303)
        self.assertEqual(callback.headers["location"], "/admin")
        for attribute in ("secure", "httponly", "samesite=lax", "max-age="):
            self.assertIn(attribute, callback.headers["set-cookie"].lower())
        bootstrap = (await self.client.get(_SESSION)).json()
        self.assertEqual(bootstrap["role"], "admin")
        self.assertNotIn("issuer:subject", str(bootstrap))
        staff = await self.client.get("/api/v1/probe/staff")
        self.assertEqual(staff.json(), {"role": "admin"})
        self.assertEqual((await self.client.post(_SIGN_OUT)).status_code, 403)
        secret = self.client.cookies[SESSION_COOKIE]
        signed_out = await self.client.post(
            _SIGN_OUT, headers={"X-CSRF-Token": bootstrap["csrf_token"]}
        )
        self.assertEqual(signed_out.status_code, 204)
        self.client.cookies.set(SESSION_COOKIE, secret)
        staff = await self.client.get("/api/v1/probe/staff")
        self.assertEqual(staff.status_code, 401)

    async def test_shopper_revocation_ends_links_and_sessions(self) -> None:
        """Check the current roster on both authorization and redemption."""
        first = await self._request_link()
        self.assertEqual((await self._redeem(first)).status_code, 303)
        second = await self._request_link()
        async with self.session_factory.begin() as database:
            await revoke_shopper(database, self.shopper_id)
        self.assertEqual((await self._redeem(second)).status_code, 401)
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])

    async def test_staff_verification_fails_closed_and_revokes(self) -> None:
        """Reject missing MFA, provider outages, and stale admin sessions."""
        self.federation.mfa = False
        callback = await self._start_staff_flow()
        self.assertEqual((await self.client.get(callback)).status_code, 403)
        self.federation.mfa = True
        self.assertEqual((await self.client.get(callback)).status_code, 401)
        callback = await self._start_staff_flow()
        self.assertEqual((await self.client.get(callback)).status_code, 303)
        self.federation.available = False
        self.assertEqual((await self.client.get(_SESSION)).status_code, 503)
        self.federation.available = True
        self.federation.remove_access()
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])
        self.federation.entitled = True
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])

    async def test_restoring_staff_access_does_not_restore_old_session(
        self,
    ) -> None:
        """Deny an old session after an unobserved access revocation."""
        callback = await self._start_staff_flow()
        self.assertEqual((await self.client.get(callback)).status_code, 303)
        self.federation.remove_access()
        self.federation.entitled = True
        self.assertIsNone((await self.client.get(_SESSION)).json()["role"])
        callback = await self._start_staff_flow()
        self.assertEqual((await self.client.get(callback)).status_code, 303)
        bootstrap = await self.client.get(_SESSION)
        self.assertEqual(bootstrap.json()["role"], "admin")

    async def test_delivery_job_retries_and_removes_encrypted_payload(
        self,
    ) -> None:
        """Retry a committed job after provider failure and purge on send."""
        response = await self.client.post(
            _LINK, json={"email": "invitee@example.com"}
        )
        self.assertEqual(response.status_code, 202)
        self.assertEqual(self.delivery.messages, [])
        self.delivery.available = False
        self.assertTrue(await self._deliver_next())
        async with self.session_factory.begin() as database:
            job = (await database.execute(select(link_delivery_job))).one()
            self.assertEqual(job.attempts, 1)
            self.assertNotIn(_ORIGIN.encode(), job.encrypted_url)
            await database.execute(
                update(link_delivery_job).values(available_at=0)
            )
        self.delivery.available = True
        self.assertTrue(await self._deliver_next())
        self.assertEqual(len(self.delivery.messages), 1)
        self.delivery.messages.clear()
        async with self.session_factory() as database:
            self.assertIsNone(await database.scalar(select(link_delivery_job)))
