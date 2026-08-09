"""
services/pdf_sanitizer.py — Security checks on raw PDF bytes.

pdfminer.six does *not* execute JavaScript or launch embedded applications,
but we still refuse malicious PDFs at the gate for defence-in-depth:

  1. Magic-bytes check  — must start with '%PDF-'
  2. Dangerous keywords — block PDFs containing JS / launch / embedded-file
     dictionary keys by scanning the raw byte stream.
  3. Page-count limit   — prevent DoS via astronomically large documents.

NOTE: The raw-byte scan (check 2) is intentionally conservative.  It will
produce false positives for PDFs that mention the word "JavaScript" inside
body text.  For a resume parser this trade-off is acceptable — legitimate
resumes do not embed scripts.
"""

import io

from pdfminer.high_level import extract_pages

from config import settings


# ── Custom exception ───────────────────────────────────────────────────────


class PDFSanitizationError(Exception):
    """
    Raised when a PDF fails any security or sanity check.
    The message is safe to surface to the caller (no internal paths / secrets).
    """


# ── Sanitizer ─────────────────────────────────────────────────────────────

# Dangerous PDF dictionary keys — upper-cased for case-insensitive matching.
# References:
#   /JavaScript, /JS   — embedded ECMAScript
#   /OpenAction        — executes an action when the file is opened
#   /Launch            — launches an external application
#   /EmbeddedFile      — contains an embedded file stream (potential dropper)
_DANGEROUS_PATTERNS: tuple[bytes, ...] = (
    b"/JAVASCRIPT",
    b"/JS ",       # trailing space avoids matching e.g. '/JPEG' or '/JSAN'
    b"/OPENACTION",
    b"/LAUNCH",
    b"/EMBEDDEDFILE",
)


def sanitize_pdf(pdf_bytes: bytes) -> None:
    """
    Validates *pdf_bytes* against security and resource limits.

    Designed to be called *before* extract_text / extract_pages so we never
    hand dangerous content to the pdfminer parser.

    Args:
        pdf_bytes: Raw bytes of the uploaded PDF.

    Raises:
        PDFSanitizationError: On any failed check.  The caller should surface
            this as an HTTP 422 Unprocessable Content response.
    """

    # ── Check 1: PDF magic bytes ───────────────────────────────────────────
    # All valid PDFs begin with the 5-byte signature '%PDF-' (ISO 32000-1 §7.5.2).
    if not pdf_bytes.startswith(b"%PDF-"):
        raise PDFSanitizationError(
            "File does not appear to be a valid PDF (missing '%PDF-' header)."
        )

    # ── Check 2: Dangerous keyword scan ───────────────────────────────────
    # Upper-case the entire byte string once to avoid multiple .upper() calls
    # per pattern, then scan for each dangerous token.
    pdf_upper: bytes = pdf_bytes.upper()

    for pattern in _DANGEROUS_PATTERNS:
        if pattern in pdf_upper:
            raise PDFSanitizationError(
                f"Dangerous PDF feature detected: '{pattern.decode('ascii', errors='replace')}'. "
                "The file will not be processed."
            )

    # ── Check 3: Page count limit ──────────────────────────────────────────
    # extract_pages is a generator — we count pages lazily so we can abort
    # as soon as we exceed the limit instead of parsing the whole document.
    page_count: int = 0
    try:
        for _ in extract_pages(io.BytesIO(pdf_bytes)):
            page_count += 1
            if page_count > settings.max_pdf_pages:
                raise PDFSanitizationError(
                    f"PDF has more than {settings.max_pdf_pages} pages. "
                    "Please submit a condensed version of your resume."
                )
    except PDFSanitizationError:
        # Re-raise our own exception without wrapping it.
        raise
    except Exception as exc:
        # pdfminer raises various internal errors for malformed PDFs.
        # We surface them as sanitization failures so the endpoint returns 422.
        raise PDFSanitizationError(
            f"PDF could not be parsed during page-count check: {exc}"
        ) from exc


def sanitize_docx(docx_bytes: bytes) -> None:
    """
    Validates *docx_bytes* against security limits.
    A DOCX is fundamentally a ZIP file, so it must start with PK.
    """
    if not docx_bytes.startswith(b"PK\x03\x04"):
        raise PDFSanitizationError(
            "File does not appear to be a valid DOCX (missing PK ZIP header)."
        )
    # Further sanitization could be done here if needed.

