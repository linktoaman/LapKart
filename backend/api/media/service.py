"""Stream protected raster images from an injected private store."""

from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from pathlib import Path
from typing import Protocol

import anyio
from pydantic_settings import BaseSettings, SettingsConfigDict

_CHUNK_SIZE = 64 * 1024


class MediaSettings(BaseSettings):
    """Optionally configure a private object directory for local preview."""

    model_config = SettingsConfigDict(
        env_prefix="MEDIA_", hide_input_in_errors=True,
    )

    local_root: Path | None = None


class MediaNotFound(Exception):
    """Indicate that a readable, supported image could not be found."""


class MediaUnavailable(Exception):
    """Indicate that the private store cannot currently serve the object."""


class MediaReader(Protocol):
    """Read object bytes without loading the whole image into memory."""

    async def read(self, size: int) -> bytes:
        """Read up to size bytes, returning fewer only at EOF."""
        ...


class MediaStorage(Protocol):
    """Open private object bytes without public URLs or redirects."""

    def open(self, key: str) -> AbstractAsyncContextManager[MediaReader]:
        """Open a reader or raise MediaNotFound or MediaUnavailable."""
        ...


class LocalMediaStorage:
    """Read curated, immutable preview files outside any static mount."""

    def __init__(self, root: Path) -> None:
        self.root = anyio.Path(root)

    @asynccontextmanager
    async def open(self, key: str) -> AsyncIterator[MediaReader]:
        """Read a regular file contained in the private media directory."""
        try:
            root = await self.root.resolve()
            candidate = await (root / key).resolve()
            if not candidate.is_relative_to(root):
                raise MediaNotFound
            if not await candidate.is_file():
                raise MediaNotFound
            async with await candidate.open("rb") as reader:
                yield reader
        except (FileNotFoundError, IsADirectoryError, ValueError):
            raise MediaNotFound from None
        except OSError:
            raise MediaUnavailable from None


def _detect_content_type(header: bytes) -> str | None:
    if header.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"):
        return "image/png"
    if header.startswith(b"\xff\xd8\xff") and len(header) == 16:
        return "image/jpeg"
    if header.startswith((b"GIF87a", b"GIF89a")) and len(header) == 16:
        return "image/gif"
    if (
        header.startswith(b"RIFF")
        and header[8:12] == b"WEBP"
        and header[12:16] in {b"VP8 ", b"VP8L", b"VP8X"}
    ):
        return "image/webp"
    return None


async def verify_image(reader: MediaReader, content_type: str) -> bytes:
    """Verify the recorded type against the raster signature before send."""
    header = await reader.read(16)
    if _detect_content_type(header) != content_type:
        raise MediaNotFound
    return header


async def stream_image(
    reader: MediaReader, header: bytes,
) -> AsyncIterator[bytes]:
    """Yield the verified prefix followed by bounded chunks."""
    yield header
    while chunk := await reader.read(_CHUNK_SIZE):
        yield chunk
