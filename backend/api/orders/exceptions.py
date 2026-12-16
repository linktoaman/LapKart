"""Define public errors for order operations."""

from api.errors import ApiError


class TrackingUnavailable(ApiError):
    """Reject all unavailable private tracking reads the same way."""

    def __init__(self) -> None:
        super().__init__(
            404, code="tracking_unavailable",
            message="A valid tracking link is required.",
        )
