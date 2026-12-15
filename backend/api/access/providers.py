"""Define the approved-provider boundary for pilot access."""

from dataclasses import dataclass
from typing import Protocol


class ProviderUnavailable(Exception):
    """A provider could not deliver or authoritatively verify a request."""


class InvalidAssertion(Exception):
    """The callback did not present a valid federation assertion."""


class LinkDelivery(Protocol):
    """Deliver a login link without recording its URL or recipient in logs."""

    async def send_link(self, email: str, url: str) -> None:
        """Deliver to an eligible address or raise ProviderUnavailable."""


@dataclass(frozen=True)
class VerifiedAssertion:
    """Represent claims returned only after provider-specific verification."""

    subject: str
    nonce: str
    mfa_verified: bool


@dataclass(frozen=True)
class StaffEntitlement:
    """Represent currently active admin access at a revocation version."""

    version: str


class StaffFederation(Protocol):
    """Verify staff identity and entitlement with an approved authority."""

    async def authorization_url(
        self, *, redirect_uri: str, state: str, nonce: str, code_challenge: str
    ) -> str:
        """Return the trusted HTTPS provider URL for an S256 code flow."""

    async def verify_callback(
        self, *, code: str, redirect_uri: str, code_verifier: str, nonce: str
    ) -> VerifiedAssertion:
        """Exchange the code and verify authenticated claims and MFA proof.

        Check the provider-specific proof, signature, issuer, audience,
        expiry, nonce, and approved MFA evidence. Use an issuer-scoped
        subject. Raise InvalidAssertion or ProviderUnavailable on failure.
        """

    async def admin_entitlement(
        self, subject: str
    ) -> StaffEntitlement | None:
        """Return live entitlement, or None for an authoritative denial.

        Change the version on every access revocation, even if access is
        restored before the next lookup. Never reuse a version. Raise
        ProviderUnavailable if live access or its version is unknown.
        """


@dataclass(frozen=True)
class AccessProviders:
    """Keep both sign-in methods disabled until adapters are supplied."""

    link_delivery: LinkDelivery | None = None
    staff_federation: StaffFederation | None = None
