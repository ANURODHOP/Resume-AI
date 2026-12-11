"""Security & format validation for uploaded PDF and DOCX resumes."""

from __future__ import annotations

import io
import zipfile

import pymupdf

from config import settings


class ResumeSanitizationError(Exception):
    """Raised when a document fails magic-byte, structure, or resource checks."""


_DANGEROUS_PDF_TOKENS: tuple[bytes, ...] = (
    b"/JAVASCRIPT",
    b"/JS ",
    b"/OPENACTION",
    b"/LAUNCH",
    b"/EMBEDDEDFILE",
)


def sanitize_pdf(pdf_bytes: bytes) -> None:
    if not pdf_bytes or len(pdf_bytes) > settings.max_pdf_size_mb * 1024 * 1024:
        raise ResumeSanitizationError(
            f"PDF must be non-empty and under {settings.max_pdf_size_mb} MB."
        )
    if not pdf_bytes.startswith(b"%PDF-"):
        raise ResumeSanitizationError("Invalid PDF file: missing '%PDF-' signature.")

    upper = pdf_bytes.upper()
    for token in _DANGEROUS_PDF_TOKENS:
        if token in upper:
            raise ResumeSanitizationError(
                f"Disallowed PDF action detected: {token.decode('ascii', errors='replace')}."
            )

    try:
        with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
            if doc.page_count == 0:
                raise ResumeSanitizationError("PDF contains zero pages.")
            if doc.page_count > settings.max_pdf_pages:
                raise ResumeSanitizationError(
                    f"PDF exceeds maximum page limit ({settings.max_pdf_pages} pages)."
                )
    except ResumeSanitizationError:
        raise
    except Exception as exc:
        raise ResumeSanitizationError(f"Malformed or unreadable PDF: {exc}") from exc


def sanitize_docx(docx_bytes: bytes) -> None:
    if not docx_bytes or len(docx_bytes) > settings.max_pdf_size_mb * 1024 * 1024:
        raise ResumeSanitizationError(
            f"DOCX must be non-empty and under {settings.max_pdf_size_mb} MB."
        )
    if not docx_bytes.startswith(b"PK\x03\x04"):
        raise ResumeSanitizationError("Invalid DOCX file: missing ZIP header.")

    try:
        with zipfile.ZipFile(io.BytesIO(docx_bytes)) as zf:
            names = set(zf.namelist())
            if "word/document.xml" not in names:
                raise ResumeSanitizationError("Invalid DOCX: missing word/document.xml.")
            total_uncompressed = sum(info.file_size for info in zf.infolist())
            if total_uncompressed > 50 * 1024 * 1024:
                raise ResumeSanitizationError("DOCX uncompressed size exceeds safety limit.")
    except ResumeSanitizationError:
        raise
    except Exception as exc:
        raise ResumeSanitizationError(f"Corrupted DOCX archive: {exc}") from exc
