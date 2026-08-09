"""
services/supabase_storage.py — Async Supabase Storage client for the parser.

Responsibilities:
  1. Maintain a lazy-initialised Supabase client singleton.
  2. Generate a short-lived signed URL for a private object in the 'resumes' bucket.
  3. Download the PDF bytes from that URL with size-limit enforcement.

The supabase-py SDK uses synchronous I/O internally, so all blocking calls
are offloaded to a thread-pool executor via asyncio.  The HTTP download uses
httpx's native async streaming so it never blocks the event loop.
"""

import asyncio
import httpx
from typing import Final
from config import settings

# Name of the Supabase Storage bucket that holds uploaded resumes.
RESUMES_BUCKET: Final[str] = "resumes"


# ── PDF download ───────────────────────────────────────────────────────────

async def download_pdf_bytes(storage_path: str) -> bytes:
    """
    Downloads the PDF at *storage_path* directly via Supabase Storage REST API
    and returns its raw bytes.

    Safety measures:
      • Uses httpx streaming so we can abort mid-download if the file is too
        large — avoids OOM for maliciously large payloads.
      • Respects the Content-Length header as an early fast-fail before
        reading any body bytes.
      • Enforces settings.max_pdf_size_mb during streaming as a belt-and-
        suspenders check (Content-Length can be spoofed or absent).
      • 30-second total timeout prevents slow-loris style stalls.
      • follow_redirects=True handles Supabase CDN redirects transparently.

    Args:
        storage_path: Relative path inside the 'resumes' bucket.

    Returns:
        Raw PDF bytes.

    Raises:
        ValueError: If the file exceeds the configured size limit, or is not found.
        httpx.HTTPStatusError: If the server returns a non-2xx status.
    """
    max_bytes: int = settings.max_pdf_size_mb * 1024 * 1024
    url = f"{settings.supabase_url}/storage/v1/object/authenticated/{RESUMES_BUCKET}/{storage_path}"
    headers = {
        "Authorization": f"Bearer {settings.supabase_service_role_key}",
        "apikey": settings.supabase_service_role_key,
    }

    async with httpx.AsyncClient(
        timeout=30.0,
        follow_redirects=True,
    ) as client:
        async with client.stream("GET", url, headers=headers) as response:
            if response.status_code == 404:
                raise ValueError("Object not found in storage.")
            response.raise_for_status()

            # Fast-fail on Content-Length if the header is present.
            content_length_str: str | None = response.headers.get("content-length")
            if content_length_str and int(content_length_str) > max_bytes:
                raise ValueError(
                    f"PDF Content-Length ({content_length_str} bytes) exceeds "
                    f"the maximum allowed size of {settings.max_pdf_size_mb} MB."
                )

            # Stream body in 8 KiB chunks, counting bytes as we go.
            chunks: list[bytes] = []
            total_received: int = 0

            async for chunk in response.aiter_bytes(chunk_size=8192):
                total_received += len(chunk)
                if total_received > max_bytes:
                    raise ValueError(
                        f"PDF body exceeded the maximum allowed size of "
                        f"{settings.max_pdf_size_mb} MB during streaming download."
                    )
                chunks.append(chunk)

            return b"".join(chunks)
