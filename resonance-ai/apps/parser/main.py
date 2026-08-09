"""
main.py — FastAPI application entry-point for the Resonance AI Parser microservice.

Service responsibilities (single responsibility principle):
  • Expose GET  /health  — liveness probe for Docker / k8s / load balancers
  • Expose POST /parse   — authenticated resume parsing pipeline

All external I/O goes through the services layer; this file only orchestrates
the pipeline and handles HTTP concerns (logging, error mapping, response shape).
"""

import logging
import sys
import asyncio
import hashlib
import hmac
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from config import settings
from middleware.auth import verify_internal_secret
from models import ErrorResponse, HealthResponse, ParseRequest, ParsedResume, ProcessResumeRequest
from services.pdf_extractor import extract_raw_text, extract_docx_raw_text, parse_resume_text
from services.pdf_sanitizer import PDFSanitizationError, sanitize_pdf, sanitize_docx
from services.supabase_storage import download_pdf_bytes


# ── Structured JSON logging ────────────────────────────────────────────────
# Output is newline-delimited JSON so it can be ingested by log aggregators
# (Datadog, Loki, CloudWatch Logs Insights) without additional parsing.
logging.basicConfig(
    level=logging.INFO,
    format='{"time": "%(asctime)s", "level": "%(levelname)s", "message": "%(message)s"}',
    stream=sys.stdout,
)
logger = logging.getLogger(__name__)

VERSION: str = "1.0.0"


# ── Application lifespan ───────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """
    Runs startup checks before accepting traffic, and cleanup on shutdown.

    FastAPI's lifespan context replaces the deprecated @app.on_event handlers.
    The generator yields once; code before `yield` is startup, after is shutdown.
    """
    logger.info(
        f"Resonance AI Parser starting — "
        f"version={VERSION} environment={settings.environment}"
    )

    # Belt-and-suspenders secret length check in case someone bypasses the
    # pydantic-settings validator by setting the env var after import.
    if len(settings.internal_service_secret) < 32:
        raise RuntimeError(
            "INTERNAL_SERVICE_SECRET must be at least 32 characters. "
            "Generate one with: python -c \"import secrets; print(secrets.token_hex(32))\""
        )

    logger.info("Startup checks passed — service ready to accept requests.")
    yield  # ← application is running here

    logger.info("Resonance AI Parser shutting down gracefully.")


# ── FastAPI application ────────────────────────────────────────────────────

app = FastAPI(
    title="Resonance AI — PDF Parser Microservice",
    description=(
        "Internal microservice that fetches resumes from Supabase Storage, "
        "sanitises them, extracts structured data with pdfminer.six, and returns "
        "a strict JSON contract to the Node.js orchestrator."
    ),
    version=VERSION,
    # Only expose interactive docs in development; never in production where
    # the service should be unreachable from the public internet anyway.
    docs_url="/docs" if settings.environment == "development" else None,
    redoc_url=None,
    lifespan=lifespan,
)


# ── CORS ───────────────────────────────────────────────────────────────────
# Restrict to the internal Docker network addresses of the Node.js API.
# This is a secondary control — primary security is the HMAC header check.
app.add_middleware(
    CORSMiddleware,
    # Allow the Node.js API on localhost (dev) and on the Docker service name (prod).
    allow_origins=["http://localhost:4000", "http://api:4000"],
    allow_methods=["POST", "GET"],
    allow_headers=["X-Internal-Secret", "X-Request-Timestamp", "Content-Type"],
)


# ── Global exception handler ───────────────────────────────────────────────


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    from fastapi.exceptions import RequestValidationError
    if isinstance(exc, HTTPException):
        raise exc
    if isinstance(exc, RequestValidationError):
        raise exc

    logger.error(
        f"Unhandled exception on {request.method} {request.url.path}: {exc}",
        exc_info=True,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=ErrorResponse(
            error="Internal server error",
            detail=str(exc),
            code="INTERNAL_ERROR",
        ).model_dump(),
    )


# ══════════════════════════════════════════════════════════════════════════════
# Endpoints
# ══════════════════════════════════════════════════════════════════════════════


@app.get(
    "/health",
    response_model=HealthResponse,
    summary="Liveness probe",
    tags=["Infrastructure"],
)
async def health_check() -> HealthResponse:
    """
    Returns service health status.  No authentication required — this endpoint
    must be reachable by Docker HEALTHCHECK and load balancer probes.
    """
    return HealthResponse(
        status="ok",
        version=VERSION,
        environment=settings.environment,
    )


@app.post(
    "/parse",
    response_model=ParsedResume,
    # The HMAC dependency runs before the handler and raises 401 on failure.
    dependencies=[Depends(verify_internal_secret)],
    summary="Parse a PDF resume from Supabase Storage",
    tags=["Parsing"],
    responses={
        401: {
            "model": ErrorResponse,
            "description": "Missing or invalid HMAC signature / expired timestamp.",
        },
        404: {
            "model": ErrorResponse,
            "description": "The specified PDF object was not found in storage.",
        },
        422: {
            "model": ErrorResponse,
            "description": "PDF failed security checks or size/page limits.",
        },
        500: {
            "model": ErrorResponse,
            "description": "Unexpected parsing failure.",
        },
    },
)
async def parse_resume(request: ParseRequest) -> ParsedResume:
    """
    Core resume parsing pipeline.

    Pipeline steps:
      1. Generate a 60-second signed URL from Supabase Storage.
      2. Download the PDF bytes via httpx streaming (size-limited).
      3. Sanitize the PDF (magic bytes, dangerous keywords, page count).
      4. Extract raw text with pdfminer.six.
      5. Parse structured fields with heuristic NLP.
      6. Return a fully-typed ParsedResume JSON response.

    Each step raises an appropriate HTTP exception on failure so errors are
    surfaced to the Node.js orchestrator with actionable status codes.
    """
    logger.info(
        f"Parse request received — "
        f"resume_id={request.resume_id} user_id={request.user_id} "
        f"path={request.storage_path}"
    )

    # ── Step 1 & 2: Download ───────────────────────────────────────────────
    try:
        import httpx
        pdf_bytes: bytes = await download_pdf_bytes(request.storage_path)
    except ValueError as exc:
        # Size limit exceeded or object not found
        logger.warning(f"PDF download rejected: {exc}")
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )
    except httpx.HTTPStatusError as exc:
        logger.error(f"Storage API returned error: {exc.response.text}")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to download PDF from storage.",
        )

    # ── Step 3: Sanitize ───────────────────────────────────────────────────
    try:
        is_docx = request.storage_path.lower().endswith(".docx")
        if is_docx:
            sanitize_docx(pdf_bytes)
        else:
            sanitize_pdf(pdf_bytes)
    except PDFSanitizationError as exc:
        logger.warning(
            f"Sanitization failed — "
            f"resume_id={request.resume_id}: {exc}"
        )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )

    # ── Steps 4 & 5: Extract and parse ────────────────────────────────────
    try:
        if is_docx:
            raw_text: str = extract_docx_raw_text(pdf_bytes)
        else:
            raw_text: str = extract_raw_text(pdf_bytes)
        parsed: ParsedResume = parse_resume_text(raw_text)
    except Exception as exc:
        logger.error(
            f"Parsing failed — resume_id={request.resume_id}: {exc}",
            exc_info=True,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to parse document content. The document may be corrupted or image-only.",
        )

    logger.info(
        f"Parse complete — "
        f"resume_id={request.resume_id} "
        f"skills={len(parsed.skills)} "
        f"experience_entries={len(parsed.experience)} "
        f"education_entries={len(parsed.education)}"
    )

    return parsed


# ──────────────────────────────────────────────────────────────────────────────
# Helper: generate HMAC headers for the Node.js callback
# ══════════════════════════════════════════════════════════════════════════════

def _make_hmac_headers() -> dict[str, str]:
    """
    Generate the HMAC-SHA256 authentication headers that the Node.js
    requireInternalAuth middleware expects.

    Protocol (mirrors Node.js middleware/internalAuth.ts):
      X-Request-Timestamp : current Unix timestamp as a decimal string
      X-Internal-Secret   : HMAC-SHA256(key=SECRET, msg=TIMESTAMP).hexdigest()
    """
    timestamp = str(int(time.time()))
    signature = hmac.new(
        key=settings.internal_service_secret.encode("utf-8"),
        msg=timestamp.encode("utf-8"),
        digestmod=hashlib.sha256,
    ).hexdigest()
    return {
        "X-Internal-Secret": signature,
        "X-Request-Timestamp": timestamp,
        "Content-Type": "application/json",
    }


async def _run_parse_and_callback(
    request: ProcessResumeRequest,
) -> None:
    """
    Background task that runs the full parse pipeline and POSTs the result
    back to the Node.js callback URL.

    This is called from the /process-resume endpoint as a FastAPI BackgroundTask
    so the HTTP response is sent immediately (202 Accepted) before the heavy
    PDF processing begins.

    Error handling:
    • Parsing failure    → logged; no callback fired (Node.js pipeline will mark 'error')
    • Callback HTTP error → logged; no retry (Node.js handles retries via its own logic)
    """
    logger.info(
        f"Background parse started — "
        f"resume_id={request.resume_id} path={request.storage_path}"
    )

    # ── Step 1 & 2: Download the resume bytes from Supabase Storage ────────────
    try:
        pdf_bytes: bytes = await download_pdf_bytes(request.storage_path)
    except Exception as exc:
        logger.error(
            f"Background task: download failed — resume_id={request.resume_id}: {exc}"
        )
        return

    # ── Step 3: Sanitize ───────────────────────────────────────────────────────
    is_docx = request.storage_path.lower().endswith(".docx")
    try:
        if is_docx:
            sanitize_docx(pdf_bytes)
        else:
            sanitize_pdf(pdf_bytes)
    except PDFSanitizationError as exc:
        logger.warning(
            f"Background task: sanitization failed — resume_id={request.resume_id}: {exc}"
        )
        return

    # ── Steps 4 & 5: Extract and parse structured data ───────────────────
    try:
        if is_docx:
            raw_text: str = extract_docx_raw_text(pdf_bytes)
        else:
            raw_text: str = extract_raw_text(pdf_bytes)
        parsed: ParsedResume = parse_resume_text(raw_text)
    except Exception as exc:
        logger.error(
            f"Background task: parsing failed — resume_id={request.resume_id}: {exc}",
            exc_info=True,
        )
        return

    # ── Step 6: POST the structured result back to Node.js ─────────────────
    # The Node.js requireInternalAuth middleware validates the HMAC headers
    # before writing anything to the database.
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                request.api_callback_url,
                json=parsed.model_dump(),
                headers=_make_hmac_headers(),
            )
            response.raise_for_status()

        logger.info(
            f"Callback success — resume_id={request.resume_id} "
            f"status={response.status_code}"
        )
    except httpx.HTTPStatusError as exc:
        logger.error(
            f"Callback HTTP error — resume_id={request.resume_id} "
            f"status={exc.response.status_code} body={exc.response.text}"
        )
    except Exception as exc:
        logger.error(
            f"Callback failed — resume_id={request.resume_id}: {exc}",
            exc_info=True,
        )


# ══════════════════════════════════════════════════════════════════════════════
# POST /process-resume  — Async webhook entry point
# ══════════════════════════════════════════════════════════════════════════════

@app.post(
    "/process-resume",
    status_code=202,
    summary="Async resume processing webhook",
    tags=["Parsing"],
    dependencies=[Depends(verify_internal_secret)],
    responses={
        202: {"description": "Processing started — result will be POSTed to api_callback_url"},
        401: {"model": ErrorResponse, "description": "Missing or invalid HMAC signature."},
        422: {"model": ErrorResponse, "description": "Invalid request body."},
    },
)
async def process_resume(
    request: ProcessResumeRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    """
    Asynchronous resume parsing webhook.

    Unlike /parse (which is synchronous and blocks until the result is ready),
    this endpoint returns 202 Accepted immediately and runs the parse pipeline
    as a FastAPI BackgroundTask.

    When parsing completes, the structured ParsedResume is POSTed back to
    the Node.js API at `request.api_callback_url`, authenticated with the
    same HMAC protocol (X-Internal-Secret / X-Request-Timestamp headers).

    The Node.js /api/v1/resumes/:id/parsed-data endpoint receives the callback,
    generates embeddings, and runs job matching — the full pipeline continues
    server-side without the browser needing to poll.

    Pipeline (runs in background):
      1. Download PDF bytes from Supabase Storage via signed URL
      2. Sanitise the PDF (magic bytes, dangerous keywords, page limits)
      3. Extract raw text with pdfminer.six
      4. Parse structured fields with heuristic NLP
      5. POST ParsedResume JSON to api_callback_url with HMAC auth headers
    """
    logger.info(
        f"Process-resume webhook received — "
        f"resume_id={request.resume_id} user_id={request.user_id}"
    )

    background_tasks.add_task(_run_parse_and_callback, request)

    return {
        "status": "accepted",
        "message": "Processing started. Result will be delivered via callback.",
        "resume_id": request.resume_id,
    }


# ── Dev-only entry point ───────────────────────────────────────────────────

if __name__ == "__main__":
    # Used for local development only: `python main.py`
    # In production the Dockerfile CMD uses uvicorn directly.
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=settings.port,
        # Auto-reload on code changes in development only.
        reload=settings.environment == "development",
        # Structured access logs in JSON format.
        log_config=None,  # Disable uvicorn's default config; we set our own above.
    )
