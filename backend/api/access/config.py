"""Load the access origin and provisional credential lifetimes."""

from cryptography.fernet import Fernet
from pydantic import AnyHttpUrl, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AccessSettings(BaseSettings):
    """Configure access without enabling any external provider."""

    model_config = SettingsConfigDict(
        env_prefix="ACCESS_", hide_input_in_errors=True
    )

    public_origin: AnyHttpUrl | None = None
    delivery_key: SecretStr | None = None
    link_ttl_seconds: int = Field(default=900, gt=0, le=3600)
    session_ttl_seconds: int = Field(default=28800, gt=0, le=86400)
    federation_ttl_seconds: int = Field(default=300, gt=0, le=900)

    @field_validator("public_origin")
    @classmethod
    def require_https_origin(
        cls, value: AnyHttpUrl | None
    ) -> AnyHttpUrl | None:
        """Reject credentials, paths, and non-HTTPS origins."""
        if value is not None and (
            value.scheme != "https"
            or value.username is not None
            or value.password is not None
            or value.path != "/"
            or value.query is not None
            or value.fragment is not None
        ):
            raise ValueError("An HTTPS origin without a path is required.")
        return value

    @field_validator("delivery_key")
    @classmethod
    def validate_delivery_key(
        cls, value: SecretStr | None
    ) -> SecretStr | None:
        """Reject invalid encryption keys without printing their value."""
        if value is not None:
            try:
                Fernet(value.get_secret_value().encode())
            except ValueError:
                raise ValueError("Invalid access delivery key.") from None
        return value

    def delivery_cipher(self) -> Fernet:
        """Require an encryption key when link delivery is enabled."""
        if self.delivery_key is None:
            raise ValueError("ACCESS_DELIVERY_KEY is required for delivery.")
        return Fernet(self.delivery_key.get_secret_value().encode())

    @property
    def origin(self) -> str | None:
        """Return the browser's serialized origin, if configured."""
        if self.public_origin is None:
            return None
        return str(self.public_origin).rstrip("/")
