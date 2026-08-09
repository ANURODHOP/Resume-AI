"""
config.py — Centralised settings loader for the Resonance AI parser service.

Pydantic-Settings reads values from environment variables (and .env file if
present).  A module-level singleton `settings` is created once at import time
so every other module can simply do `from config import settings`.
"""

from typing import Literal
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """
    All configuration comes from environment variables only — never from
    hard-coded values.  pydantic-settings validates types and constraints at
    startup, so the service fails fast on misconfiguration rather than at
    request time.
    """

    model_config = SettingsConfigDict(
        # Load a .env file when present (ignored in production containers
        # where env vars are injected directly).
        env_file=".env",
        env_file_encoding="utf-8",
        # Extra fields in .env are silently ignored — avoids brittle startup
        # failures when a shared .env has keys for sibling services.
        extra="ignore",
        # Variable names are case-insensitive on all platforms.
        case_sensitive=False,
    )

    # ── Supabase ────────────────────────────────────────────────────────────
    supabase_url: str
    supabase_service_role_key: str

    # ── Internal HMAC auth ──────────────────────────────────────────────────
    # Shared secret used to verify requests from the Node.js orchestrator.
    # Must be at least 32 bytes (256-bit) to provide adequate HMAC security.
    internal_service_secret: str

    # ── Runtime ────────────────────────────────────────────────────────────
    port: int = 8000
    environment: Literal["development", "production", "test"] = "development"

    # ── PDF Limits ─────────────────────────────────────────────────────────
    max_pdf_pages: int = 50
    max_pdf_size_mb: int = 10

    # ── Validators ─────────────────────────────────────────────────────────

    @field_validator("internal_service_secret")
    @classmethod
    def secret_min_length(cls, v: str) -> str:
        """Enforce a minimum 32-character secret so HMAC is cryptographically safe."""
        if len(v) < 32:
            raise ValueError(
                "INTERNAL_SERVICE_SECRET must be at least 32 characters long."
            )
        return v

    @field_validator("max_pdf_size_mb")
    @classmethod
    def size_in_range(cls, v: int) -> int:
        """Guard against accidentally allowing massive uploads."""
        if v < 1 or v > 100:
            raise ValueError("MAX_PDF_SIZE_MB must be between 1 and 100.")
        return v

    @field_validator("max_pdf_pages")
    @classmethod
    def pages_in_range(cls, v: int) -> int:
        if v < 1 or v > 500:
            raise ValueError("MAX_PDF_PAGES must be between 1 and 500.")
        return v


# Module-level singleton — imported by every other module in the service.
# Constructed once; pydantic-settings raises on startup if any required var
# is missing, which is exactly the fail-fast behaviour we want.
settings = Settings()
