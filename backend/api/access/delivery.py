"""Process encrypted link delivery jobs in a separate worker."""

import asyncio
import logging
from time import time

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from api.access.config import AccessSettings
from api.access.models import invite, link_delivery_job, shopper_link
from api.access.providers import LinkDelivery, ProviderUnavailable
from api.config import Settings
from api.db import build_engine

_LOGGER = logging.getLogger("lapkart.access.delivery")
_MAX_ATTEMPTS = 3
_SEND_TIMEOUT = 10
_LEASE_SECONDS = 30
_POLL_SECONDS = 2


async def deliver_next(
    sessions: async_sessionmaker[AsyncSession], cipher: Fernet,
    provider: LinkDelivery,
) -> bool:
    """Claim one ready job, then send and finalize without a held lock."""
    now = int(time())
    job = link_delivery_job
    link = shopper_link
    active = (
        select(link.c.verifier_hash)
        .select_from(link.join(invite))
        .where(
            link.c.expires_at > now,
            link.c.revoked_at.is_(None),
            link.c.consumed_at.is_(None),
            invite.c.revoked_at.is_(None),
        )
    )
    ready = and_(job.c.available_at <= now, job.c.attempts < _MAX_ATTEMPTS)
    candidate = (
        select(job.c.verifier_hash)
        .where(ready)
        .order_by(job.c.available_at, job.c.verifier_hash)
        .limit(1)
        .correlate(None)
        .scalar_subquery()
    )
    async with sessions.begin() as database:
        await database.execute(
            delete(job).where(or_(
                job.c.verifier_hash.not_in(active),
                and_(
                    job.c.attempts >= _MAX_ATTEMPTS, job.c.available_at <= now
                ),
            ))
        )
        claimed = await database.execute(
            update(job)
            .where(job.c.verifier_hash == candidate, ready)
            .values(
                available_at=now + _LEASE_SECONDS, attempts=job.c.attempts + 1
            )
            .returning(
                job.c.verifier_hash, job.c.encrypted_url, job.c.attempts
            )
        )
        queued = claimed.one_or_none()
        if queued is None:
            return False
        recipient = await database.scalar(
            select(invite.c.email)
            .select_from(link.join(invite))
            .where(link.c.verifier_hash == queued.verifier_hash)
        )

    sent = recipient is None
    if recipient is not None:
        try:
            async with asyncio.timeout(_SEND_TIMEOUT):
                url = cipher.decrypt(queued.encrypted_url).decode()
                await provider.send_link(recipient, url)
            sent = True
        except (
            InvalidToken, ProviderUnavailable, TimeoutError, UnicodeDecodeError
        ):
            _LOGGER.warning("Shopper link delivery attempt failed.")

    owned = (
        job.c.verifier_hash == queued.verifier_hash,
        job.c.attempts == queued.attempts,
    )
    async with sessions.begin() as database:
        if sent or queued.attempts >= _MAX_ATTEMPTS:
            await database.execute(delete(job).where(*owned))
        else:
            retry_at = int(time()) + 5 * queued.attempts
            await database.execute(
                update(job).where(*owned).values(available_at=retry_at)
            )
    return True


async def run_worker(
    database_settings: Settings, access_settings: AccessSettings,
    provider: LinkDelivery,
) -> None:
    """Run the delivery loop with an approved adapter until cancelled."""
    cipher = access_settings.delivery_cipher()
    engine = build_engine(database_settings)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        while True:
            if not await deliver_next(sessions, cipher, provider):
                await asyncio.sleep(_POLL_SECONDS)
    finally:
        await engine.dispose()
