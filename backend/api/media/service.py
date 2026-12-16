"""Stream verified raster images from an injected private store."""

from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal, Protocol, runtime_checkable

import anyio
from anyio import BrokenWorkerProcess, CapacityLimiter, to_process
from PIL import Image
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

_CHUNK_SIZE = 64 * 1024
_RASTER_WORKERS = CapacityLimiter(2)
_UPLOAD_TYPES = {
    "PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp",
}


class UploadPolicy(BaseModel):
    """Approved raster formats and per-image input/output limits."""

    formats: Annotated[set[Literal["PNG", "JPEG", "WEBP"]], Field(min_length=1)]
    max_bytes: Annotated[int, Field(gt=0, le=10_000_000)]
    max_pixels: Annotated[int, Field(gt=0, le=16_000_000)]


class MediaSettings(BaseSettings):
    """Optionally configure a private object directory for local preview."""

    model_config = SettingsConfigDict(
        env_prefix="MEDIA_", hide_input_in_errors=True,
    )

    local_root: Path | None = None
    upload_policy: UploadPolicy | None = None


class MediaNotFound(Exception):
    """Indicate that a readable, supported image could not be found."""


class MediaUnavailable(Exception):
    """Indicate that the private store cannot currently serve the object."""


class InvalidUpload(Exception):
    """Indicate that a raster could not be accepted or safely normalized."""


class UploadTooLarge(InvalidUpload):
    """Indicate that an upload exceeds the configured byte or pixel limit."""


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


@dataclass(frozen=True)
class StoredImage:
    """Carry server-resolved metadata for a private image object."""

    key: str = field(repr=False)
    content_type: str


@runtime_checkable
class WritableMediaStorage(MediaStorage, Protocol):
    """Publish new objects only to a private, read-after-write store."""

    async def put(self, key: str, content: bytes, content_type: str) -> None:
        """Store complete bytes or raise MediaUnavailable."""
        ...


class LocalMediaStorage:
    """Store private preview objects outside any static mount."""

    def __init__(self, root: Path) -> None:
        self.root = anyio.Path(root)

    async def put(self, key: str, content: bytes, content_type: str) -> None:
        """Atomically expose a complete local object under its generated key."""
        await anyio.to_thread.run_sync(self._write, key, content)

    def _write(self, key: str, content: bytes) -> None:
        temporary = None
        try:
            root = Path(self.root).resolve()
            destination = (root / key).resolve()
            if not destination.is_relative_to(root):
                raise MediaUnavailable
            destination.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=destination.parent, delete=False) as file:
                temporary = Path(file.name)
                file.write(content)
            temporary.replace(destination)
        except (OSError, ValueError):
            raise MediaUnavailable from None
        finally:
            if temporary is not None:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    pass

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


def _sanitize_raster(
    content: bytes, policy: UploadPolicy,
) -> tuple[bytes, str]:
    try:
        with Image.open(BytesIO(content), formats=list(policy.formats)) as source:
            image_format = source.format
            if image_format not in policy.formats:
                raise InvalidUpload
            if source.width * source.height > policy.max_pixels:
                raise UploadTooLarge
            if getattr(source, "is_animated", False):
                raise InvalidUpload
            source.verify()
        with Image.open(BytesIO(content), formats=[image_format]) as source:
            mode = "RGB" if image_format == "JPEG" else "RGBA"
            with Image.new(mode, source.size) as clean:
                with source.convert(mode) as pixels:
                    clean.paste(pixels)
                with BytesIO() as output:
                    clean.save(output, format=image_format)
                    if output.tell() > policy.max_bytes:
                        raise UploadTooLarge
                    return output.getvalue(), _UPLOAD_TYPES[image_format]
    except Image.DecompressionBombError:
        raise UploadTooLarge from None
    except (OSError, SyntaxError, ValueError):
        raise InvalidUpload from None


async def sanitize_upload(
    chunks: AsyncIterator[bytes], policy: UploadPolicy,
) -> tuple[bytes, str]:
    """Limit streamed input and re-encode pixels without source metadata."""
    received = bytearray()
    async for chunk in chunks:
        if len(received) + len(chunk) > policy.max_bytes:
            raise UploadTooLarge
        received.extend(chunk)
    try:
        return await to_process.run_sync(
            _sanitize_raster, bytes(received), policy,
            limiter=_RASTER_WORKERS,
        )
    except BrokenWorkerProcess:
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


@asynccontextmanager
async def open_image_stream(
    storage: MediaStorage, image: StoredImage,
) -> AsyncIterator[AsyncIterator[bytes]]:
    """Verify the signature before sending and keep the reader open."""
    async with storage.open(image.key) as reader:
        header = await verify_image(reader, image.content_type)
        yield stream_image(reader, header)
