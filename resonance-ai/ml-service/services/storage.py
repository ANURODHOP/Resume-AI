"""Supabase Storage download helper for uploaded PDF/DOCX resumes."""

from __future__ import annotations

import httpx

from config import settings


async def download_storage_bytes(storage_path: str) -> bytes:
    """Downloads a file from the Supabase 'resumes' bucket via signed URL."""
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise RuntimeError(
            "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to download from Storage."
        )

    from supabase import create_client

    client = create_client(settings.supabase_url, settings.supabase_service_role_key)
    signed = client.storage.from_("resumes").create_signed_url(storage_path, 60)
    signed_url = signed.get("signedURL") or signed.get("signedUrl")
    if not signed_url:
        raise ValueError(f"Resume file not found in storage: {storage_path}")

    max_bytes = settings.max_pdf_size_mb * 1024 * 1024
    async with httpx.AsyncClient(timeout=30.0) as http_client:
        resp = await http_client.get(signed_url)
        resp.raise_for_status()
        data = resp.content
        if len(data) > max_bytes:
            raise ValueError(f"File exceeds max size of {settings.max_pdf_size_mb} MB.")
        return data
