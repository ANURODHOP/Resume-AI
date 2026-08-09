"""
services/pdf_extractor.py — Core PDF text extraction and heuristic resume parsing.

Architecture note:
  This module is intentionally pure Python with no async I/O — all the work
  is CPU-bound (pdfminer parsing + regex).  Callers (main.py) run this in the
  default thread pool via asyncio.to_thread if they need to keep the event loop
  responsive, but since FastAPI runs sync functions in a thread pool automatically
  it is safe to call these functions directly from async route handlers too.

Parsing strategy:
  pdfminer → raw text → line-by-line heuristic section detection → typed models.

  This is a best-effort, heuristic parser.  Structured data quality depends on
  how well-formatted the resume is.  The Gemini enrichment layer downstream
  can fill gaps.
"""

import io
import re

from pdfminer.high_level import extract_text

from models import EducationEntry, ExperienceEntry, ParsedResume


# ══════════════════════════════════════════════════════════════════════════════
# Public API
# ══════════════════════════════════════════════════════════════════════════════


def extract_raw_text(pdf_bytes: bytes) -> str:
    """
    Extracts all text from *pdf_bytes* using pdfminer.six.

    pdfminer reconstructs the logical reading order from the PDF's character
    positions, which works better than pypdf for multi-column layouts.

    Args:
        pdf_bytes: Sanitized raw PDF bytes.

    Returns:
        Full plain-text content of the PDF.
    """
    return extract_text(io.BytesIO(pdf_bytes))


def extract_docx_raw_text(docx_bytes: bytes) -> str:
    """
    Extracts all text from *docx_bytes* using python-docx.

    Args:
        docx_bytes: Raw DOCX bytes.

    Returns:
        Full plain-text content of the DOCX.
    """
    import docx
    from docx.text.paragraph import Paragraph
    
    doc = docx.Document(io.BytesIO(docx_bytes))
    paragraphs = [Paragraph(p, doc._body) for p in doc.element.xpath('//w:p')]
    return "\n".join(p.text for p in paragraphs if p.text.strip())



def parse_resume_text(raw_text: str) -> ParsedResume:
    """
    Converts raw resume text into a structured :class:`ParsedResume`.

    Strategy:
      1. Extract contact information with targeted regexes.
      2. Split the text into named sections using a keyword-based header detector.
      3. Apply section-specific parsers for skills, experience, education, etc.

    Args:
        raw_text: Plain text returned by extract_raw_text.

    Returns:
        A fully-validated ParsedResume instance.
    """
    # Normalise: strip blank lines, remove leading/trailing whitespace per line.
    lines: list[str] = [ln.strip() for ln in raw_text.split("\n") if ln.strip()]

    # ── Contact info ───────────────────────────────────────────────────────
    email: str | None = _extract_email(raw_text)
    phone: str | None = _extract_phone(raw_text)
    linkedin: str | None = _extract_linkedin(raw_text)
    full_name: str | None = _extract_name(lines)

    # ── Section-based parsing ──────────────────────────────────────────────
    sections: dict[str, list[str]] = _split_into_sections(lines)

    summary: str | None = _parse_summary(sections.get("summary", []))
    skills: list[str] = _parse_skills(sections.get("skills", []))
    experience: list[ExperienceEntry] = _parse_experience(sections.get("experience", []))
    education: list[EducationEntry] = _parse_education(sections.get("education", []))
    certifications: list[str] = _parse_certifications(sections.get("certifications", []))

    return ParsedResume(
        full_name=full_name or "",
        email=email or "",
        phone=phone,
        linkedin=linkedin,
        summary=summary,
        skills=skills,
        experience=experience,
        education=education,
        certifications=certifications,
        # Cap raw_text at 50 000 chars.  Supabase text columns have a practical
        # limit and the downstream Gemini call has a token budget.
        raw_text=raw_text[:50_000],
    )


# ══════════════════════════════════════════════════════════════════════════════
# Contact-information extractors
# ══════════════════════════════════════════════════════════════════════════════


def _extract_email(text: str) -> str | None:
    """Returns the first email address found in *text*, or None."""
    match = re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", text)
    return match.group(0) if match else None


def _extract_phone(text: str) -> str | None:
    """
    Returns the first phone-like string found in *text*, or None.

    The pattern is intentionally broad to handle international formats
    (+1 800-555-0100, (800) 555‑0100, +91 98765 43210, etc.).
    """
    match = re.search(
        r"[\+]?[(]?[0-9]{1,4}[)]?[-\s\.]?[(]?[0-9]{1,4}[)]?"
        r"[-\s\.]?[0-9]{4,6}[-\s\.]?[0-9]{0,8}",
        text,
    )
    return match.group(0).strip() if match else None


def _extract_linkedin(text: str) -> str | None:
    """
    Returns the first LinkedIn profile URL found in *text*, or None.
    Normalises the result to always start with 'https://'.
    """
    match = re.search(r"linkedin\.com/in/[\w\-]+", text, re.IGNORECASE)
    if match:
        raw = match.group(0)
        # Avoid double-prefixing if the text already had 'https://'
        return raw if raw.startswith("http") else f"https://{raw}"
    return None


def _extract_name(lines: list[str]) -> str | None:
    """
    Heuristic: the candidate's name is usually the very first prominent line
    — title-cased or all-caps, no digits, no '@' symbol.

    We look only at the first five lines to avoid matching section headers.
    """
    for line in lines[:5]:
        if (
            len(line) > 3
            and not any(ch.isdigit() for ch in line)
            and "@" not in line
            and "http" not in line.lower()
        ):
            return line
    return None


# ══════════════════════════════════════════════════════════════════════════════
# Section detection
# ══════════════════════════════════════════════════════════════════════════════

# Mapping from canonical section key → list of header keywords to recognise.
# Comparison is done on the lower-cased, colon-stripped line.
SECTION_HEADERS: dict[str, list[str]] = {
    "summary": ["summary", "objective", "profile", "about", "professional summary"],
    "skills": [
        "skills",
        "technical skills",
        "technologies",
        "competencies",
        "tools",
        "core competencies",
        "key skills",
    ],
    "experience": [
        "experience",
        "work experience",
        "employment",
        "work history",
        "professional experience",
        "career history",
    ],
    "education": [
        "education",
        "academic",
        "qualifications",
        "degrees",
        "academic background",
    ],
    "certifications": [
        "certifications",
        "certificates",
        "licenses",
        "credentials",
        "professional certifications",
    ],
}


def _split_into_sections(lines: list[str]) -> dict[str, list[str]]:
    """
    Partitions *lines* into named sections by detecting section-header lines.

    A line is treated as a section header if, after lower-casing and stripping
    trailing colons/spaces, it exactly matches or *contains* a known keyword.
    Content lines following a header are accumulated under that section's key.

    Lines that appear before any recognised header are ignored (they typically
    contain the candidate's name and contact info already extracted separately).

    Returns:
        dict mapping section key → list of content lines.
    """
    sections: dict[str, list[str]] = {}
    current_section: str | None = None

    for line in lines:
        normalised = line.lower().strip(": \t")
        matched = False

        for section_key, keywords in SECTION_HEADERS.items():
            # Exact match first (faster), then substring match.
            if normalised in keywords or any(kw in normalised for kw in keywords):
                current_section = section_key
                # Initialise list if we haven't seen this section before;
                # if the section appears twice (e.g. duplicate headers) we
                # continue appending to the existing list.
                if current_section not in sections:
                    sections[current_section] = []
                matched = True
                break

        if not matched and current_section is not None:
            sections[current_section].append(line)

    return sections


# ══════════════════════════════════════════════════════════════════════════════
# Section-specific parsers
# ══════════════════════════════════════════════════════════════════════════════


def _parse_summary(lines: list[str]) -> str | None:
    """Joins summary lines into a single paragraph, or returns None."""
    text = " ".join(lines).strip()
    return text if text else None


def _parse_skills(lines: list[str]) -> list[str]:
    """
    Parses skills from a list of lines.

    Handles both:
      • Comma/pipe/bullet-separated items on a single line
        ("Python, FastAPI, PostgreSQL | Docker")
      • One skill per line

    Returns a deduplicated, order-preserving list.
    """
    skills: list[str] = []
    for line in lines:
        # Split on common delimiters used in skill lists.
        parts = re.split(r"[,•|\t]+", line)
        for part in parts:
            cleaned = part.strip(" •-–*")
            # Filter out noise: must be more than 1 character.
            if cleaned and len(cleaned) > 1:
                skills.append(cleaned)

    # dict.fromkeys preserves insertion order while deduplicating.
    return list(dict.fromkeys(skills))


# ── Date utilities ─────────────────────────────────────────────────────────

# Matches:
#   "January 2022", "Jan 2022"  → captured groups (1) month name, (2) year
#   "2022"                      → captured group (3) year-only
#   "Present", "Current", "Now" → captured group (4)
_DATE_PATTERN: re.Pattern[str] = re.compile(
    r"(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|"
    r"Dec(?:ember)?)\s*(\d{4})"
    r"|\b(\d{4})\b"
    r"|(Present|Current|Now)",
    re.IGNORECASE,
)

_MONTH_MAP: dict[str, str] = {
    "jan": "01", "feb": "02", "mar": "03", "apr": "04",
    "may": "05", "jun": "06", "jul": "07", "aug": "08",
    "sep": "09", "oct": "10", "nov": "11", "dec": "12",
}


def _normalize_date(text: str) -> str | None:
    """
    Extracts and normalises the first date-like token in *text* to YYYY-MM.

    Returns None for "Present / Current / Now" (signals an ongoing role).
    Returns None if no date token is found.
    """
    m = _DATE_PATTERN.search(text)
    if not m:
        return None
    # Group 4: Present/Current/Now → ongoing role, represented as None
    if m.group(4):
        return None
    # Groups 1 & 2: "Month Year" → exact YYYY-MM
    if m.group(1) and m.group(2):
        month_abbr = m.group(1)[:3].lower()
        month_num = _MONTH_MAP.get(month_abbr, "01")
        return f"{m.group(2)}-{month_num}"
    # Group 3: bare year → default to January of that year
    if m.group(3):
        return f"{m.group(3)}-01"
    return None


# ── Experience parser ──────────────────────────────────────────────────────


def _parse_experience(lines: list[str]) -> list[ExperienceEntry]:
    """
    Heuristic experience parser.

    A new job entry is detected when a line contains a date range
    (two date tokens separated by '–', '-', or the word 'present').
    The lines immediately following are assumed to be the job title, then
    the company name, then bullet points.

    This works well for the common Western resume format.  Non-standard
    formats will produce partially-populated entries.
    """
    entries: list[ExperienceEntry] = []
    # Accumulator dict for the entry being built; None means no entry started.
    current: dict | None = None

    for line in lines:
        has_date = bool(_DATE_PATTERN.search(line))
        is_date_range = has_date and (
            "–" in line or "-" in line or "present" in line.lower()
        )

        if is_date_range:
            # Flush the previous entry before starting a new one.
            if current:
                entries.append(_build_experience_entry(current))

            # Try to split the line into start/end halves.
            # Use maxsplit=1 so we don't accidentally split inside a company name.
            parts = re.split(r"\s*[–-]\s*", line, maxsplit=1)
            start_date = _normalize_date(parts[0]) or "2000-01"
            end_date = _normalize_date(parts[1]) if len(parts) > 1 else None

            current = {
                "company": "",
                "title": "",
                "start_date": start_date,
                "end_date": end_date,
                "bullets": [],
            }

        elif current is not None:
            # Lines after the date header: title → company → bullets
            if not current["title"]:
                current["title"] = line
            elif not current["company"]:
                current["company"] = line
            else:
                # Treat as a bullet point if it starts with a bullet marker
                # OR is a sufficiently long descriptive sentence.
                if line.startswith(("•", "-", "*", "–")) or len(line) > 40:
                    bullet = line.lstrip("•-*– ").strip()
                    if bullet:
                        current["bullets"].append(bullet)

    # Flush the last accumulated entry.
    if current:
        entries.append(_build_experience_entry(current))

    return entries


def _build_experience_entry(data: dict) -> ExperienceEntry:
    """
    Constructs an ExperienceEntry from the accumulator dict, supplying
    safe fallback values for required fields that the heuristic could not fill.
    """
    return ExperienceEntry(
        company=data["company"] or "Unknown Company",
        title=data["title"] or "Unknown Title",
        start_date=data["start_date"],
        end_date=data["end_date"],
        bullets=data["bullets"],
    )


# ── Education parser ───────────────────────────────────────────────────────

# Keywords that strongly suggest a degree line.
_DEGREE_KEYWORDS: tuple[str, ...] = (
    "bachelor",
    "master",
    "phd",
    "ph.d",
    "b.s",
    "m.s",
    "b.a",
    "m.a",
    "mba",
    "doctorate",
    "associate",
    "b.tech",
    "m.tech",
    "b.e",
    "m.e",
)


def _parse_education(lines: list[str]) -> list[EducationEntry]:
    """
    Heuristic education parser.

    Looks for lines that contain degree keywords to start a new entry.
    Subsequent lines fill institution → field in that order.
    """
    entries: list[EducationEntry] = []
    current: dict | None = None

    for line in lines:
        lower = line.lower()

        if any(kw in lower for kw in _DEGREE_KEYWORDS):
            # Flush previous entry.
            if current:
                entries.append(_build_education_entry(current))

            year_match = re.search(r"\b(\d{4})\b", line)
            current = {
                "institution": "",
                "degree": line,
                "field": "",
                "graduation_year": int(year_match.group(1)) if year_match else None,
            }

        elif current is not None:
            if not current["institution"]:
                current["institution"] = line
            elif not current["field"]:
                current["field"] = line
            # Any additional lines (e.g. GPA) are silently ignored.

    if current:
        entries.append(_build_education_entry(current))

    return entries


def _build_education_entry(data: dict) -> EducationEntry:
    return EducationEntry(
        institution=data["institution"] or "Unknown Institution",
        degree=data["degree"],
        field=data["field"] or "Not specified",
        graduation_year=data["graduation_year"],
    )


# ── Certifications parser ──────────────────────────────────────────────────


def _parse_certifications(lines: list[str]) -> list[str]:
    """
    Returns certification names with bullet markers stripped.
    Blank lines and pure-whitespace lines are filtered out.
    """
    return [
        line.lstrip("•-*– ").strip()
        for line in lines
        if line.strip()
    ]
