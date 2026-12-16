"""Keep tracking verification separate from checkout replay encryption."""

from base64 import b64decode
from binascii import Error as Base64Error
from functools import lru_cache
from hashlib import sha256
from hmac import compare_digest
from secrets import token_bytes

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from api.opaque import is_secret


class _ReplaySettings(BaseSettings):
    """Read the replay key injected by the platform's secret store."""

    model_config = SettingsConfigDict(
        env_prefix="LAPKART_CHECKOUT_", hide_input_in_errors=True,
    )

    replay_key: SecretStr | None = None


def tracking_verifier(order_id: str, credential: str) -> str:
    """Derive the verifier for an independently generated tracking secret."""
    return sha256(f"tracking:v1:{order_id}:{credential}".encode()).hexdigest()


def matches_tracking_credential(
    order_id: str, credential: str | None, verifier: str,
) -> bool:
    """Check a presented credential without decrypting any replay data."""
    if credential is None or not is_secret(credential):
        return False
    return compare_digest(tracking_verifier(order_id, credential), verifier)


@lru_cache(maxsize=1)
def _preview_cipher() -> AESGCM:
    return AESGCM(AESGCM.generate_key(bit_length=256))


def _cipher(allow_preview_key: bool) -> AESGCM:
    configured = _ReplaySettings().replay_key
    if configured is None:
        if allow_preview_key:
            return _preview_cipher()
        raise RuntimeError("Checkout replay key is not configured.")
    try:
        key = b64decode(configured.get_secret_value(), b"-_", validate=True)
    except (Base64Error, ValueError):
        raise RuntimeError("Checkout replay key is invalid.") from None
    if len(key) != 32:
        raise RuntimeError("Checkout replay key is invalid.")
    return AESGCM(key)


_NONCE_SIZE = 12


class ConfirmationReplay:
    """Protect a confirmation with a cart, key, request, and order binding.

    Inject LAPKART_CHECKOUT_REPLAY_KEY as a base64-encoded 32-byte key.
    Unconfigured SQLite previews use a process-local key and support
    replay only until restart. Configure a stable key for durable replay.
    """

    def __init__(
        self, cart_id: str, key_hash: str, request_hash: str, order_id: str,
        *, allow_preview_key: bool,
    ) -> None:
        self._binding = (
            f"confirmation:v1:{cart_id}:{key_hash}:{request_hash}:{order_id}"
        ).encode()
        self._cipher = _cipher(allow_preview_key)

    def seal(self, confirmation: bytes) -> bytes:
        """Encrypt and authenticate the original confirmation snapshot."""
        nonce = token_bytes(_NONCE_SIZE)
        return nonce + self._cipher.encrypt(nonce, confirmation, self._binding)

    def open(self, ciphertext: bytes) -> bytes:
        """Decrypt a snapshot only under the original submission binding."""
        nonce = ciphertext[:_NONCE_SIZE]
        return self._cipher.decrypt(
            nonce, ciphertext[_NONCE_SIZE:], self._binding,
        )
