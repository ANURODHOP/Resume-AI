"""HMAC-SHA256 internal service authentication for ML service endpoints."""

from __future__ import annotations

import hashlib
import hmac
import time

from fastapi import Header, HTTPException, status

from config import settings

MAX_TIMESTAMP_DRIFT_SECS = 300


async def verify_internal_secret(
    x_internal_secret: str | None = Header(default=None),
    x_request_timestamp: str | None = Header(default=None),
) -> None:
    """Validates HMAC-SHA256 signature when INTERNAL_SERVICE_SECRET is configured."""
    secret = settings.internal_service_secret
    if not secret:
        # In local standalone dev/test without shared secret configured, allow local calls
        if settings.environment == "production":
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="INTERNAL_SERVICE_SECRET is not configured in production.",
            )
        return

    if not x_internal_secret or not x_request_timestamp:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Internal-Secret or X-Request-Timestamp header.",
        )

    try:
        ts = int(x_request_timestamp)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid X-Request-Timestamp.",
        ) from exc

    if abs(int(time.time()) - ts) > MAX_TIMESTAMP_DRIFT_SECS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Expired request timestamp.",
        )

    expected = hmac.new(
        key=secret.encode("utf-8"),
        msg=x_request_timestamp.encode("utf-8"),
        digestmod=hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected, x_internal_secret):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal HMAC signature.",
        )
