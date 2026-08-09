"""
models.py — All Pydantic v2 data contracts for the parser microservice.

These models define the strict JSON boundary between this service and its
callers/consumers.  Any change here is a breaking API contract change.
"""

import re
from pydantic import BaseModel, field_validator


# ── Inbound request ────────────────────────────────────────────────────────


class ParseRequest(BaseModel):
    """
    Request body sent by the Node.js orchestrator to the /parse endpoint.

    storage_path  — path *within* the Supabase 'resumes' bucket,
                    e.g. "550e8400-e29b-41d4-a716-446655440000/resume.pdf"
    user_id       — UUID of the owning user (for logging / audit trail)
    resume_id     — UUID of the resume record in the DB
    """

    storage_path: str
    user_id: str
    resume_id: str

    @field_validator("storage_path")
    @classmethod
    def validate_storage_path(cls, v: str) -> str:
        """
        Prevent directory-traversal attacks.
        The path must be a relative, forward-slash separated key — never
        an absolute path and never containing '..' segments.
        """
        if ".." in v or v.startswith("/"):
            raise ValueError(
                "Invalid storage path: must be relative and must not contain '..'"
            )
        return v


class ProcessResumeRequest(BaseModel):
    """
    Request body sent by the Node.js orchestrator to the new /process-resume
    endpoint, which is the async webhook pattern entry point.

    On receiving this request the Flask service:
      1. Downloads and parses the resume (same pipeline as /parse)
      2. POSTs the structured ParsedResume payload back to the Node.js
         callback URL: POST /api/v1/resumes/{resume_id}/parsed-data

    This fire-and-forget design prevents the Next.js frontend from experiencing
    long HTTP timeouts while Python crunches the document.

    api_callback_url — Full URL of the Node.js parsed-data callback endpoint.
                       Injected by Node.js so Flask never needs to know the
                       Node.js base URL from config.
    """

    storage_path: str
    user_id: str
    resume_id: str
    api_callback_url: str

    @field_validator("storage_path")
    @classmethod
    def validate_storage_path(cls, v: str) -> str:
        """Prevent directory-traversal attacks (same rule as ParseRequest)."""
        if ".." in v or v.startswith("/"):
            raise ValueError(
                "Invalid storage path: must be relative and must not contain '..'"
            )
        return v

    @field_validator("api_callback_url")
    @classmethod
    def validate_callback_url(cls, v: str) -> str:
        """Ensure the callback target looks like a real URL, not a path injection."""
        if not v.startswith(("http://", "https://")):
            raise ValueError(
                "api_callback_url must be an absolute HTTP/HTTPS URL."
            )
        return v


# ── Sub-models for ParsedResume ────────────────────────────────────────────


class ExperienceEntry(BaseModel):
    """A single work-experience entry extracted from the resume."""

    company: str
    title: str
    # Dates are stored as YYYY-MM strings for easy comparison / sorting.
    start_date: str
    # None means "present / current role".
    end_date: str | None = None
    bullets: list[str] = []

    @field_validator("start_date", "end_date", mode="before")
    @classmethod
    def validate_date_format(cls, v: str | None) -> str | None:
        """
        Accepts YYYY-MM strings only (or None for end_date).
        Called *before* the field is set so we can normalise incoming data
        from the parser before the model rejects it.
        """
        if v is not None and not re.match(r"^\d{4}-\d{2}$", v):
            raise ValueError(
                f"Date '{v}' must be in YYYY-MM format, e.g. '2023-06'"
            )
        return v


class EducationEntry(BaseModel):
    """A single academic qualification extracted from the resume."""

    institution: str
    degree: str
    field: str
    # Graduation year may not be present on all resumes.
    graduation_year: int | None = None


# ── Primary output contract ────────────────────────────────────────────────


class ParsedResume(BaseModel):
    """
    The canonical parsed-resume output.  This is what the /parse endpoint
    returns and what the Node.js orchestrator stores in the database.

    raw_text is capped at 50 000 chars to keep DB row sizes manageable.
    All list fields default to empty so callers never receive null arrays.
    """

    full_name: str
    email: str
    phone: str | None = None
    linkedin: str | None = None
    summary: str | None = None
    skills: list[str] = []
    experience: list[ExperienceEntry] = []
    education: list[EducationEntry] = []
    certifications: list[str] = []
    raw_text: str


# ── Utility response models ────────────────────────────────────────────────


class HealthResponse(BaseModel):
    """Returned by GET /health — used by Docker HEALTHCHECK and load balancers."""

    status: str
    version: str
    environment: str


class ErrorResponse(BaseModel):
    """
    Uniform error shape for all 4xx / 5xx responses.
    `code` is a machine-readable constant (e.g. 'INTERNAL_ERROR') so clients
    can branch on it without parsing the human-readable `detail` string.
    """

    error: str
    detail: str | None = None
    code: str
