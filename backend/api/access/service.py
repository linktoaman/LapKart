"""Issue and verify opaque access proofs and server-managed sessions."""

import re
from base64 import urlsafe_b64encode
from dataclasses import dataclass
from hashlib import sha256
from hmac import compare_digest, digest
from secrets import token_urlsafe
from time import time
from typing import Literal

from cryptography.fernet import Fernet
from sqlalchemy import delete, insert, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from api.access.models import (
    federation_flow,
    invite,
    link_delivery_job,
    session,
    shopper_link,
)

Role = Literal["shopper", "admin"]
_SECRET_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")


@dataclass(frozen=True)
class Identity:
    """Carry a verified internal identity and its server-derived role."""

    role: Role
    shopper_id: str | None = None
    staff_subject: str | None = None
    staff_version: str | None = None


def new_secret() -> str:
    """Generate a URL-safe credential with 256 bits of entropy."""
    return token_urlsafe(32)


def is_secret(value: str | None) -> bool:
    """Check the format before computing or comparing a verifier."""
    return value is not None and _SECRET_PATTERN.fullmatch(value) is not None


def _hash(secret: str) -> str:
    return sha256(secret.encode("ascii")).hexdigest()


def _derived_secret(key: str, purpose: str) -> str:
    proof = digest(key.encode("ascii"), purpose.encode("ascii"), "sha256")
    return urlsafe_b64encode(proof).decode("ascii").rstrip("=")


def csrf_token(session_secret: str) -> str:
    """Derive a separate, session-bound forgery token for SPA bootstrap."""
    return _derived_secret(session_secret, "access:csrf")


def csrf_matches(secret: str, supplied: str | None) -> bool:
    """Compare the submitted token without disclosing the cookie value."""
    return supplied is not None and is_secret(supplied) and compare_digest(
        supplied, csrf_token(secret)
    )


def federation_proof(browser: str, state: str) -> tuple[str, str, str]:
    """Return the distinct nonce, PKCE verifier and S256 challenge."""
    nonce = _derived_secret(browser, f"access:nonce:{state}")
    verifier = _derived_secret(browser, f"access:pkce:{state}")
    challenge = urlsafe_b64encode(sha256(verifier.encode("ascii")).digest())
    return nonce, verifier, challenge.decode("ascii").rstrip("=")


def _now() -> int:
    return int(time())


async def provision_invite(database: AsyncSession, email: str) -> str:
    """Insert an approved invite without changing an existing identity."""
    recipient = email.strip()
    normalized = recipient.casefold()
    local, separator, domain = recipient.partition("@")
    if (
        not (local and separator and domain)
        or "@" in domain
        or len(recipient) > 254
        or len(normalized) > 254
        or any(not character.isprintable() or character.isspace()
               for character in recipient)
    ):
        raise ValueError("Invalid roster email.")
    insert_invite = (
        sqlite_insert if database.get_bind().dialect.name == "sqlite"
        else postgres_insert
    )
    await database.execute(
        insert_invite(invite)
        .values(shopper_id=new_secret(), email=recipient, email_key=normalized)
        .on_conflict_do_nothing(index_elements=[invite.c.email_key])
    )
    result = await database.execute(
        select(invite.c.shopper_id).where(invite.c.email_key == normalized)
    )
    return result.scalar_one()


async def issue_link(
    database: AsyncSession, email: str, ttl: int, *,
    link_base: str, cipher: Fernet,
) -> None:
    """Commit the verifier and encrypted delivery job for an active invite."""
    normalized = email.strip().casefold()
    result = await database.execute(
        update(invite)
        .where(invite.c.email_key == normalized, invite.c.revoked_at.is_(None))
        .values(revoked_at=None)
        .returning(invite.c.shopper_id)
    )
    shopper_id = result.scalar_one_or_none()
    if shopper_id is None:
        return
    secret = new_secret()
    verifier = _hash(secret)
    now = _now()
    await database.execute(
        insert(shopper_link).values(
            verifier_hash=verifier,
            shopper_id=shopper_id,
            expires_at=now + ttl,
        )
    )
    await database.execute(
        insert(link_delivery_job).values(
            verifier_hash=verifier,
            encrypted_url=cipher.encrypt(f"{link_base}#{secret}".encode()),
            available_at=now,
            attempts=0,
        )
    )


async def redeem_link(database: AsyncSession, secret: str) -> str | None:
    """Serialize with roster changes, then conditionally consume once."""
    verifier = _hash(secret)
    eligible_link = select(shopper_link.c.shopper_id).where(
        shopper_link.c.verifier_hash == verifier,
        shopper_link.c.expires_at > _now(),
        shopper_link.c.consumed_at.is_(None),
        shopper_link.c.revoked_at.is_(None),
    )
    result = await database.execute(
        update(invite)
        .where(
            invite.c.shopper_id == eligible_link.scalar_subquery(),
            invite.c.revoked_at.is_(None),
        )
        .values(revoked_at=None)
        .returning(invite.c.shopper_id)
    )
    shopper_id = result.scalar_one_or_none()
    if shopper_id is None:
        return None
    now = _now()
    consumed = await database.execute(
        update(shopper_link)
        .where(
            shopper_link.c.verifier_hash == verifier,
            shopper_link.c.shopper_id == shopper_id,
            shopper_link.c.expires_at > now,
            shopper_link.c.consumed_at.is_(None),
            shopper_link.c.revoked_at.is_(None),
        )
        .values(consumed_at=now)
        .returning(shopper_link.c.shopper_id)
    )
    consumed_id = consumed.scalar_one_or_none()
    if consumed_id is not None:
        await database.execute(
            delete(link_delivery_job).where(
                link_delivery_job.c.verifier_hash == verifier
            )
        )
    return consumed_id


async def revoke_shopper(database: AsyncSession, shopper_id: str) -> None:
    """Invalidate an invite and all its outstanding credentials together."""
    now = _now()
    for table in (invite, shopper_link, session):
        await database.execute(
            update(table)
            .where(
                table.c.shopper_id == shopper_id, table.c.revoked_at.is_(None)
            )
            .values(revoked_at=now)
        )
    await database.execute(
        delete(link_delivery_job).where(
            link_delivery_job.c.verifier_hash.in_(
                select(shopper_link.c.verifier_hash).where(
                    shopper_link.c.shopper_id == shopper_id
                )
            )
        )
    )


async def save_federation_flow(
    database: AsyncSession, state: str, browser: str, ttl: int
) -> None:
    """Bind an expiring federation flow to the initiating browser."""
    await database.execute(
        insert(federation_flow).values(
            state_hash=_hash(state),
            browser_hash=_hash(browser),
            expires_at=_now() + ttl,
        )
    )


async def consume_federation_flow(
    database: AsyncSession, state: str, browser: str
) -> bool:
    """Spend a matching browser-bound state at most once."""
    now = _now()
    result = await database.execute(
        update(federation_flow)
        .where(
            federation_flow.c.state_hash == _hash(state),
            federation_flow.c.browser_hash == _hash(browser),
            federation_flow.c.expires_at > now,
            federation_flow.c.consumed_at.is_(None),
        )
        .values(consumed_at=now)
        .returning(federation_flow.c.state_hash)
    )
    return result.scalar_one_or_none() is not None


async def create_session(
    database: AsyncSession, identity: Identity, old_secret: str | None,
    ttl: int,
) -> str:
    """Start a fresh server session and invalidate the replaced cookie."""
    if old_secret is not None and is_secret(old_secret):
        await revoke_session(database, old_secret)
    secret = new_secret()
    await database.execute(
        insert(session).values(
            verifier_hash=_hash(secret),
            shopper_id=identity.shopper_id,
            staff_subject=identity.staff_subject,
            staff_version=identity.staff_version,
            expires_at=_now() + ttl,
        )
    )
    return secret


async def find_session(
    database: AsyncSession, secret: str
) -> Identity | None:
    """Read an unexpired session and recheck active shopper eligibility."""
    result = await database.execute(
        select(
            session.c.staff_subject, session.c.staff_version,
            invite.c.shopper_id,
        )
        .select_from(session.outerjoin(invite))
        .where(
            session.c.verifier_hash == _hash(secret),
            session.c.expires_at > _now(),
            session.c.revoked_at.is_(None),
            invite.c.revoked_at.is_(None),
        )
    )
    identity = result.one_or_none()
    if identity is None:
        return None
    if identity.staff_subject is not None:
        return Identity(
            "admin", staff_subject=identity.staff_subject,
            staff_version=identity.staff_version,
        )
    if identity.shopper_id is not None:
        return Identity("shopper", shopper_id=identity.shopper_id)
    return None


async def revoke_session(database: AsyncSession, secret: str) -> None:
    """End a session without relying on browser cookie deletion."""
    await database.execute(
        update(session)
        .where(
            session.c.verifier_hash == _hash(secret),
            session.c.revoked_at.is_(None),
        )
        .values(revoked_at=_now())
    )


async def revoke_admin_sessions(
    database: AsyncSession, subject: str
) -> None:
    """Invalidate all sessions for a revoked workforce subject."""
    await database.execute(
        update(session)
        .where(
            session.c.staff_subject == subject,
            session.c.revoked_at.is_(None),
        )
        .values(revoked_at=_now())
    )
