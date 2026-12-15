"""Load runtime configuration shared by the API and migrations."""

from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

BACKEND_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    """Read database and API documentation settings from the environment."""

    model_config = SettingsConfigDict(hide_input_in_errors=True)

    database_url: SecretStr | None = None
    database_mode: Literal["local", "managed"] = "local"
    api_docs_enabled: bool = False

    def database_dsn(self) -> URL:
        """Select the async driver or use the local SQLite database."""
        raw_url = (
            self.database_url.get_secret_value().strip()
            if self.database_url is not None
            else ""
        )
        if not raw_url:
            if self.database_mode == "managed":
                raise ValueError("DATABASE_URL is required in managed mode.")
            return URL.create(
                "sqlite+aiosqlite", database=str(BACKEND_ROOT / "lapkart.db")
            )

        try:
            url = make_url(raw_url)
        except (ArgumentError, ValueError):
            raise ValueError("DATABASE_URL is invalid.") from None

        if url.get_backend_name() in {"postgres", "postgresql"}:
            if self.database_mode == "managed" and not url.database:
                raise ValueError(
                    "DATABASE_URL must name a PostgreSQL database."
                )
            return url.set(drivername="postgresql+psycopg")
        if self.database_mode == "managed":
            raise ValueError(
                "DATABASE_URL must use PostgreSQL in managed mode."
            )
        if url.get_backend_name() == "sqlite":
            return url.set(drivername="sqlite+aiosqlite")
        raise ValueError("DATABASE_URL must use PostgreSQL or SQLite.")
