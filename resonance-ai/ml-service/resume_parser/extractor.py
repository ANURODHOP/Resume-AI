"""Layout-aware PDF and DOCX text + metadata extraction using PyMuPDF, pdfplumber, and python-docx."""

from __future__ import annotations

import io
import logging
import re
import unicodedata
from dataclasses import dataclass

import docx
import pdfplumber
import pymupdf
from docx.text.paragraph import Paragraph
from PIL import Image

from schemas import LayoutMetadata

logger = logging.getLogger(__name__)


@dataclass
class ExtractedDocument:
    raw_text: str
    layout: LayoutMetadata


_LIGATURES = {
    "\ufb00": "ff",
    "\ufb01": "fi",
    "\ufb02": "fl",
    "\ufb03": "ffi",
    "\ufb04": "ffl",
    "\u200b": "",
    "\ufeff": "",
    "\xa0": " ",
}


def normalize_extracted_text(text: str) -> str:
    """Cleans ligatures, zero-width chars, smart punctuation, and excessive whitespace."""
    if not text:
        return ""
    for bad, good in _LIGATURES.items():
        text = text.replace(bad, good)
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # Remove non-printable control chars except newline & tab
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    # Collapse spaces/tabs within lines while preserving line breaks
    cleaned_lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.split("\n")]
    # Collapse 3+ consecutive blank lines into 2
    out = "\n".join(cleaned_lines)
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out.strip()


def _detect_multi_column_blocks(blocks: list[tuple], page_width: float) -> bool:
    """Detects whether a page uses side-by-side text columns."""
    if page_width <= 0 or len(blocks) < 4:
        return False
    mid_x = page_width / 2.0
    left_blocks = [b for b in blocks if b[2] < mid_x + 20 and len(str(b[4]).strip()) > 15]
    right_blocks = [b for b in blocks if b[0] > mid_x - 20 and len(str(b[4]).strip()) > 15]
    return len(left_blocks) >= 2 and len(right_blocks) >= 2


def _sort_blocks_reading_order(blocks: list[tuple], page_width: float) -> list[tuple]:
    """
    Sorts text blocks in logical reading order.
    If two columns are detected, reads left column top-to-bottom then right column,
    after any full-width header banner at the top of the page.
    """
    text_blocks = [b for b in blocks if len(b) >= 5 and str(b[4]).strip()]
    if not _detect_multi_column_blocks(text_blocks, page_width):
        return sorted(text_blocks, key=lambda b: (round(b[1], 1), round(b[0], 1)))

    mid_x = page_width / 2.0
    header_blocks = [b for b in text_blocks if (b[2] - b[0]) > page_width * 0.58 and b[1] < 160]
    body_blocks = [b for b in text_blocks if b not in header_blocks]

    left_col = sorted([b for b in body_blocks if (b[0] + b[2]) / 2.0 <= mid_x], key=lambda b: b[1])
    right_col = sorted([b for b in body_blocks if (b[0] + b[2]) / 2.0 > mid_x], key=lambda b: b[1])
    header_sorted = sorted(header_blocks, key=lambda b: b[1])
    return header_sorted + left_col + right_col


def _try_ocr_page(page: pymupdf.Page) -> str:
    """Attempts OCR on a single scanned PDF page if Tesseract is installed."""
    try:
        import pytesseract

        pix = page.get_pixmap(dpi=200)
        img = Image.open(io.BytesIO(pix.tobytes("png")))
        return pytesseract.image_to_string(img) or ""
    except Exception as exc:
        logger.info("OCR unavailable or failed on scanned PDF page: %s", exc)
        return ""


def extract_pdf_document(pdf_bytes: bytes) -> ExtractedDocument:
    """Extracts text and ATS-relevant layout metadata from PDF bytes."""
    page_texts: list[str] = []
    font_names: set[str] = set()
    has_multi_column = False
    is_scanned_pdf = False
    ocr_used = False
    page_count = 0

    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        page_count = doc.page_count
        for page in doc:
            rect = page.rect
            blocks = page.get_text("blocks")
            if _detect_multi_column_blocks(blocks, rect.width):
                has_multi_column = True

            ordered = _sort_blocks_reading_order(blocks, rect.width)
            page_txt = "\n".join(str(b[4]).strip() for b in ordered if str(b[4]).strip())

            # Collect embedded fonts for ATS readability inspection
            try:
                for f in page.get_fonts(full=True):
                    if len(f) >= 4 and f[3]:
                        font_names.add(str(f[3]).split("+")[-1])
            except Exception:
                pass

            # Scanned PDF detection: page has images and minimal selectable text
            if len(page_txt.strip()) < 40 and len(page.get_images()) > 0:
                is_scanned_pdf = True
                ocr_text = _try_ocr_page(page)
                if ocr_text.strip():
                    ocr_used = True
                    page_txt = ocr_text

            if page_txt.strip():
                page_texts.append(page_txt)

    # Secondary check via pdfplumber for table detection
    table_count = 0
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as plum:
            for p in plum.pages[:10]:
                tables = p.find_tables()
                if tables:
                    table_count += len(tables)
    except Exception as exc:
        logger.debug("pdfplumber table scan skipped: %s", exc)

    raw_text = normalize_extracted_text("\n\n".join(page_texts))
    words = [w for w in raw_text.split() if w]

    return ExtractedDocument(
        raw_text=raw_text,
        layout=LayoutMetadata(
            file_type="pdf",
            page_count=max(page_count, 1),
            word_count=len(words),
            char_count=len(raw_text),
            has_tables=table_count > 0,
            table_count=table_count,
            has_multi_column=has_multi_column,
            font_names=sorted(font_names)[:15],
            is_scanned_pdf=is_scanned_pdf,
            ocr_used=ocr_used,
        ),
    )


def extract_docx_document(docx_bytes: bytes) -> ExtractedDocument:
    """
    Extracts paragraphs, tables, headers/footers, and DrawingML textboxes from DOCX,
    avoiding duplicate text from Word's mc:Fallback / nested shapes.
    """
    doc = docx.Document(io.BytesIO(docx_bytes))
    chunks: list[str] = []
    seen_lines: set[str] = set()

    def _add_line(txt: str) -> None:
        cleaned = txt.strip()
        if cleaned and cleaned not in seen_lines:
            seen_lines.add(cleaned)
            chunks.append(cleaned)

    # Header text (some candidates put contact details in document header)
    for section in doc.sections:
        for hdr_para in section.header.paragraphs:
            _add_line(hdr_para.text)

    # Body paragraphs in document order
    for para in doc.paragraphs:
        _add_line(para.text)

    # Tables
    table_count = len(doc.tables)
    for table in doc.tables:
        for row in table.rows:
            row_cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if row_cells:
                _add_line(" | ".join(dict.fromkeys(row_cells)))

    # Textboxes / shapes (common in designer/Canva/Word-template DOCX resumes).
    # Exclude mc:Fallback nodes so mc:Choice and mc:Fallback don't duplicate content.
    textbox_ps = doc.element.xpath(
        ".//w:txbxContent[not(ancestor::*[local-name()='Fallback'])]//w:p"
    )
    has_textboxes = len(textbox_ps) > 0
    if has_textboxes:
        # Rebuild in visual/textbox order; keep MAX JOHNSON / header lines near top if present
        tx_lines: list[str] = []
        for p_el in textbox_ps:
            text = Paragraph(p_el, doc._body).text.strip()
            if text and text not in seen_lines:
                seen_lines.add(text)
                tx_lines.append(text)
        # Put name/title short header lines first if the first lines in body are missing
        if len(chunks) <= 2 and tx_lines:
            # Heuristic: move lines with '@' or all-caps short name toward front for _extract_name
            front = [ln for ln in tx_lines if (ln.isupper() and len(ln.split()) <= 4) or "@" in ln]
            rest = [ln for ln in tx_lines if ln not in front]
            chunks.extend(front + rest)
        else:
            chunks.extend(tx_lines)

    font_names: set[str] = set()
    for para in doc.paragraphs[:60]:
        for run in para.runs:
            if run.font and run.font.name:
                font_names.add(run.font.name)

    raw_text = normalize_extracted_text("\n".join(chunks))
    words = [w for w in raw_text.split() if w]
    approx_pages = max(1, (len(words) // 450) + (1 if len(words) % 450 > 80 else 0))

    return ExtractedDocument(
        raw_text=raw_text,
        layout=LayoutMetadata(
            file_type="docx",
            page_count=approx_pages,
            word_count=len(words),
            char_count=len(raw_text),
            has_tables=table_count > 0 or has_textboxes,
            table_count=table_count,
            has_multi_column=has_textboxes,
            font_names=sorted(font_names)[:15],
            is_scanned_pdf=False,
            ocr_used=False,
        ),
    )
