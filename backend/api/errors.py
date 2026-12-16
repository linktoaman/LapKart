"""Define the public API error envelope and shared HTTP handlers."""

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, Response

_ERROR_DEFAULTS = {
    400: ("bad_request", "The request is invalid."),
    401: ("unauthenticated", "A verified session is required."),
    403: ("forbidden", "The session does not have the required role."),
    404: ("not_found", "The requested resource is unavailable."),
    405: ("method_not_allowed", "This method is not allowed."),
    409: ("conflict", "The request conflicts with the current state."),
    422: ("invalid_values", "One or more request values are invalid."),
    500: ("internal_error", "The request could not be completed."),
}
_PROTOCOL_HEADERS = {"allow", "retry-after", "www-authenticate"}


class ErrorEnvelope(BaseModel):
    """Describe an API failure without including request data."""

    code: str
    message: str
    fields: dict[str, str] | None = None
    items: list[dict[str, str]] | None = None
    correlation_id: str


class ApiError(HTTPException):
    """Raise a public failure with optional, explicitly safe references."""

    def __init__(
        self,
        status_code: int,
        *,
        code: str | None = None,
        message: str | None = None,
        fields: dict[str, str] | None = None,
        items: list[dict[str, str]] | None = None,
    ) -> None:
        super().__init__(status_code)
        self.code = code
        self.message = message
        self.fields = fields
        self.items = items


def _error_response(
    request: Request, status_code: int, exc: HTTPException | None = None
) -> JSONResponse:
    default_status = 500 if status_code >= 500 else 400
    code, message = _ERROR_DEFAULTS.get(
        status_code, _ERROR_DEFAULTS[default_status]
    )
    if isinstance(exc, ApiError):
        code = exc.code or code
        message = exc.message or message
    headers = {
        name: value
        for name, value in ((exc.headers if exc else None) or {}).items()
        if name.lower() in _PROTOCOL_HEADERS
    }
    envelope = ErrorEnvelope(
        code=code,
        message=message,
        fields=exc.fields if isinstance(exc, ApiError) else None,
        items=exc.items if isinstance(exc, ApiError) else None,
        correlation_id=request.state.correlation_id,
    )
    return JSONResponse(
        envelope.model_dump(exclude_none=True),
        status_code=status_code,
        headers=headers,
    )


async def handle_http_error(request: Request, exc: HTTPException) -> Response:
    """Use safe defaults instead of echoing an exception's detail."""
    if exc.status_code < 200 or exc.status_code in {204, 205, 304}:
        return Response(status_code=exc.status_code, headers=exc.headers)
    return _error_response(request, exc.status_code, exc)


async def handle_validation_error(
    request: Request, _exc: RequestValidationError
) -> JSONResponse:
    """Reject invalid inputs without echoing values or dynamic keys."""
    return _error_response(request, 422)


def internal_error_response(request: Request) -> JSONResponse:
    """Return a generic server error without exposing its cause."""
    return _error_response(request, 500)
