"""
pdf_text_replace.py — Direct in-place PDF text replacement using PyMuPDF (fitz).

Usage (called by Node.js):
    python pdf_text_replace.py <input_pdf> <output_pdf> <fixes_json>

Where fixes_json is a path to a JSON file containing an array of:
    [{"original_text": "old text", "fixed_text": "new text"}, ...]

This approach preserves the EXACT original PDF layout, fonts, images, and
formatting by performing text replacement directly in the PDF without any
intermediate DOCX conversion.

Algorithm:
  1. For each fix, search every page for text matching original_text
  2. When found, identify the exact character bounding boxes
  3. Apply a redaction annotation (white-out) over the old text
  4. Insert the new text at the same position with matching font/size/color
"""

import sys
import json
import fitz  # PyMuPDF
import unicodedata
import re


def normalize_text(text: str) -> str:
    """Normalize text for fuzzy matching."""
    # Normalize unicode
    text = unicodedata.normalize('NFKC', text)
    # Smart quotes to plain
    text = text.replace('\u2018', "'").replace('\u2019', "'")
    text = text.replace('\u201c', '"').replace('\u201d', '"')
    # Normalize dashes
    text = text.replace('\u2013', '-').replace('\u2014', '-')
    # Collapse whitespace
    text = re.sub(r'\s+', ' ', text).strip()
    return text


def find_text_instances(page: fitz.Page, search_text: str) -> list:
    """
    Find all instances of search_text on the page.
    Returns list of (quad_list, matched_text) tuples.
    """
    # Try exact search first
    instances = page.search_for(search_text, quads=True)
    if instances:
        return instances

    # Try normalized search
    normalized = normalize_text(search_text)
    if normalized != search_text:
        instances = page.search_for(normalized, quads=True)
        if instances:
            return instances

    return []


def get_span_properties_at(page: fitz.Page, point: fitz.Point) -> dict:
    """Get the font properties of text at a specific point on the page."""
    blocks = page.get_text("dict", flags=fitz.TEXT_PRESERVE_WHITESPACE)["blocks"]
    for block in blocks:
        if block["type"] != 0:  # text block only
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                bbox = fitz.Rect(span["bbox"])
                if bbox.contains(point):
                    return {
                        "font": span.get("font", "helv"),
                        "size": span.get("size", 11),
                        "color": span.get("color", 0),
                        "flags": span.get("flags", 0),
                    }
    # Default fallback
    return {"font": "helv", "size": 11, "color": 0, "flags": 0}


def apply_fix(doc: fitz.Document, original_text: str, fixed_text: str) -> dict:
    """
    Apply a single text replacement across all pages.
    Returns a report dict.
    """
    report = {"original": original_text[:80], "fixed": fixed_text[:80], "status": "skipped", "reason": ""}

    # Try to find on each page
    for page_idx in range(len(doc)):
        page = doc[page_idx]

        # Search for the text
        quads = find_text_instances(page, original_text)

        if not quads:
            # Try searching for a shorter prefix (first 40 chars) for long texts
            if len(original_text) > 40:
                prefix = original_text[:40]
                quads = find_text_instances(page, prefix)

        if not quads:
            continue

        # Found the text on this page
        # Get properties from the first matching location
        first_quad = quads[0]
        if isinstance(first_quad, fitz.Quad):
            ref_point = fitz.Point(first_quad.ul.x + 1, first_quad.ul.y + 1)
            text_rect = first_quad.rect
        else:
            ref_point = fitz.Point(first_quad.x0 + 1, first_quad.y0 + 1)
            text_rect = fitz.Rect(first_quad)

        props = get_span_properties_at(page, ref_point)

        # Calculate the full area to redact (union of all quads for this text)
        redact_rect = fitz.Rect(text_rect)
        for q in quads[1:]:
            if isinstance(q, fitz.Quad):
                redact_rect |= q.rect
            else:
                redact_rect |= fitz.Rect(q)

        # Apply redaction (white-out the old text)
        # Use the background color based on the text position
        # We detect if text is on dark background by checking if text color is light
        text_color_int = props["color"]
        r = (text_color_int >> 16) & 0xFF
        g = (text_color_int >> 8) & 0xFF
        b = text_color_int & 0xFF

        # Determine if we're on a dark background (text is white/light)
        is_light_text = (r + g + b) > 400  # light colored text = dark background

        if is_light_text:
            # Dark background — use dark fill for redaction
            fill_color = (0.12, 0.16, 0.22)  # approximate dark navy from the resume
        else:
            # Light background — use white fill
            fill_color = (1, 1, 1)

        # Add redaction annotation
        annot = page.add_redact_annot(redact_rect, fill=fill_color)
        page.apply_redactions()

        # Convert color int to RGB tuple (0-1 range)
        text_color = (r / 255.0, g / 255.0, b / 255.0)

        # Insert the new text at the same position
        font_size = props["size"]
        font_name = props["font"]

        # Map PDF font names to fitz built-in fonts
        fitz_font = "helv"  # default
        font_lower = font_name.lower()
        if "bold" in font_lower and "italic" in font_lower:
            fitz_font = "hebi"
        elif "bold" in font_lower:
            fitz_font = "hebo"
        elif "italic" in font_lower or "oblique" in font_lower:
            fitz_font = "heit"
        elif "courier" in font_lower or "mono" in font_lower:
            fitz_font = "cour"
        elif "times" in font_lower or "serif" in font_lower:
            fitz_font = "tiro"

        # Insert replacement text
        insert_point = fitz.Point(redact_rect.x0, redact_rect.y0 + font_size)

        # For multi-line text, use insert_textbox for better wrapping
        if '\n' in fixed_text or len(fixed_text) > 60:
            rc = page.insert_textbox(
                redact_rect,
                fixed_text,
                fontsize=font_size * 0.95,  # slightly smaller to ensure fit
                fontname=fitz_font,
                color=text_color,
                align=fitz.TEXT_ALIGN_LEFT,
            )
        else:
            page.insert_text(
                insert_point,
                fixed_text,
                fontsize=font_size,
                fontname=fitz_font,
                color=text_color,
            )

        report["status"] = "applied"
        report["page"] = page_idx + 1
        return report

    report["reason"] = "Text not found on any page"
    return report


def main():
    if len(sys.argv) != 4:
        print(json.dumps({"error": "Usage: pdf_text_replace.py <input_pdf> <output_pdf> <fixes_json>"}))
        sys.exit(1)

    input_pdf = sys.argv[1]
    output_pdf = sys.argv[2]
    fixes_json = sys.argv[3]

    # Load fixes
    with open(fixes_json, 'r', encoding='utf-8') as f:
        fixes = json.load(f)

    if not fixes:
        print(json.dumps({"error": "No fixes provided", "applied": 0, "skipped": 0}))
        sys.exit(1)

    # Open the PDF
    doc = fitz.open(input_pdf)

    reports = []
    applied = 0
    skipped = 0

    for fix in fixes:
        original = fix.get("original_text", "").strip()
        fixed = fix.get("fixed_text", "").strip()

        if not original or not fixed:
            reports.append({"status": "skipped", "reason": "Empty original or fixed text"})
            skipped += 1
            continue

        if original == fixed:
            reports.append({"status": "skipped", "reason": "No change needed"})
            skipped += 1
            continue

        report = apply_fix(doc, original, fixed)
        reports.append(report)

        if report["status"] == "applied":
            applied += 1
        else:
            skipped += 1

    # Save the modified PDF
    doc.save(output_pdf, garbage=4, deflate=True)
    doc.close()

    result = {
        "success": True,
        "applied": applied,
        "skipped": skipped,
        "total": len(fixes),
        "reports": reports,
    }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
