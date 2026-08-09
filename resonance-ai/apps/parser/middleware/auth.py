"""
middleware/auth.py — HMAC-based internal authentication for the parser service.

The Node.js orchestrator signs every request with HMAC-SHA256 so that
only authorised internal callers can reach the /parse endpoint.  This
prevents accidental or malicious direct exposure if the service is
ever reachable outside the Docker network.

Protocol (mirrors the Node.js side):
  Header X-Request-Timestamp : current Unix timestamp as a decimal string
  Header X-Internal-Secret   : HMAC-SHA256( key=SECRET, msg=TIMESTAMP ).hexdigest()

Security properties:
  • Replay attack prevention — timestamp must be within ±60 seconds of server time.
  • Constant-time comparison   — uses hmac.compare_digest to prevent timing attacks.
  • No fallback / debug bypass — the check is unconditional regardless of environment.
"""

import hashlib
import hmac
import time

from fastapi import HTTPException, Request, status

from config import settings


async def verify_internal_secret(request: Request) -> None:
    """
    FastAPI dependency that validates an HMAC-signed request.

    Raises HTTP 401 on any of:
      - Missing X-Internal-Secret or X-Request-Timestamp headers
      - Timestamp that is more than 60 seconds away from the server clock
      - HMAC signature that does not match
    """

    secret_header: str | None = request.headers.get("X-Internal-Secret")
    timestamp_header: str | None = request.headers.get("X-Request-Timestamp")

    # ── 1. Presence check ──────────────────────────────────────────────────
    if not secret_header or not timestamp_header:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication headers: X-Internal-Secret and X-Request-Timestamp are required.",
        )

    # ── 2. Timestamp parse & staleness check (replay-attack prevention) ────
    try:
        request_time = int(timestamp_header)
    except ValueError:
        # timestamp_header was not a plain integer string
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid timestamp format — must be a Unix epoch integer.",
        )

    # Allow a ±60-second window to accommodate reasonable clock skew between
    # the Node.js host and this Python container.
    if abs(time.time() - request_time) > 60:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Request timestamp expired — possible replay attack.",
        )

    # ── 3. HMAC verification ───────────────────────────────────────────────
    # The Node side computes:  HMAC-SHA256(key=SECRET, msg=TIMESTAMP_STRING)
    # We replicate that here and compare with constant-time digest to prevent
    # timing-side-channel leakage of the secret.
    #
    # Correct Python 3.11 API:
    #   hmac.new(key: bytes, msg: bytes | None = None, digestmod = '') -> HMAC
    # Note: it is `hmac.new`, NOT `hmac.HMAC(...)` directly (though both work;
    # hmac.new is the documented public constructor).
    expected_mac: str = hmac.new(
        key=settings.internal_service_secret.encode("utf-8"),
        msg=timestamp_header.encode("utf-8"),
        digestmod=hashlib.sha256,
    ).hexdigest()

    # compare_digest is mandatory here — do NOT use `==`.
    # It runs in O(n) time regardless of where the strings diverge, making
    # timing attacks infeasible.
    if not hmac.compare_digest(expected_mac, secret_header):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid HMAC signature.",
        )
    # If we reach here the request is authentic — return None (FastAPI dependency)
