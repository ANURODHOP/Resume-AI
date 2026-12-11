"""Structured resume parser converting extracted text + layout into ParsedResume."""

from __future__ import annotations

import datetime
import re

from resume_parser.extractor import ExtractedDocument, normalize_extracted_text
from schemas import (
    EducationEntry,
    ExperienceEntry,
    LayoutMetadata,
    ParsedResume,
    ProjectEntry,
)
from skill_extraction.extractor import extract_skills_from_text

SECTION_ALIASES: dict[str, list[str]] = {
    "summary": [
        "summary",
        "professional summary",
        "executive summary",
        "career summary",
        "objective",
        "career objective",
        "profile",
        "about",
        "about me",
    ],
    "skills": [
        "skills",
        "technical skills",
        "core skills",
        "key skills",
        "technologies",
        "tech stack",
        "competencies",
        "core competencies",
        "tools & technologies",
        "skills & tools",
    ],
    "experience": [
        "experience",
        "work experience",
        "professional experience",
        "employment",
        "employment history",
        "work history",
        "career history",
        "internships",
        "experience & internships",
    ],
    "projects": [
        "projects",
        "key projects",
        "personal projects",
        "academic projects",
        "technical projects",
        "selected projects",
    ],
    "education": [
        "education",
        "academic background",
        "academic qualifications",
        "qualifications",
        "degrees",
        "education & training",
    ],
    "certifications": [
        "certifications",
        "certificates",
        "licenses",
        "licenses & certifications",
        "credentials",
        "professional certifications",
    ],
    "achievements": [
        "achievements",
        "awards",
        "honors",
        "honors & awards",
        "accomplishments",
        "publications",
        "extracurricular",
    ],
}

_HEADER_LOOKUP: dict[str, str] = {
    alias: key
    for key, aliases in SECTION_ALIASES.items()
    for alias in aliases
}

_MONTH_MAP: dict[str, int] = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

_DATE_TOKEN_RE = re.compile(
    r"(?:(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember|t)?|Oct(?:ober)?|Nov(?:ember)?|"
    r"Dec(?:ember)?)\s*\.?,?\s*((?:19|20)\d{2}))"
    r"|((?:0?[1-9]|1[0-2])/(?:19|20)\d{2})"
    r"|\b((?:19|20)\d{2})\b"
    r"|\b(Present|Current|Now|Ongoing|Till\s+Date)\b",
    re.IGNORECASE,
)

_DATE_RANGE_RE = re.compile(
    r"((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s*,?\s*(?:19|20)\d{2})|"
    r"(?:(?:0?[1-9]|1[0-2])/(?:19|20)\d{2})|\b(?:19|20)\d{2}\b)"
    r"\s*(?:–|—|-|to|through)\s*"
    r"((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s*,?\s*(?:19|20)\d{2})|"
    r"(?:(?:0?[1-9]|1[0-2])/(?:19|20)\d{2})|\b(?:19|20)\d{2}\b|Present|Current|Now|Ongoing|Till\s+Date)",
    re.IGNORECASE,
)


def _parse_single_date(token: str) -> tuple[int, int] | None:
    """Returns (year, month) or None if ongoing/unparseable."""
    t = token.strip()
    if re.match(r"^(Present|Current|Now|Ongoing|Till\s+Date)$", t, re.IGNORECASE):
        return None
    m_month_yr = re.match(
        r"^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
        r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember|t)?|Oct(?:ober)?|Nov(?:ember)?|"
        r"Dec(?:ember)?)\s*\.?,?\s*((?:19|20)\d{2})$",
        t,
        re.IGNORECASE,
    )
    if m_month_yr:
        return int(m_month_yr.group(2)), _MONTH_MAP[m_month_yr.group(1).lower()]
    m_slash = re.match(r"^(0?[1-9]|1[0-2])/((?:19|20)\d{2})$", t)
    if m_slash:
        return int(m_slash.group(2)), int(m_slash.group(1))
    m_yr = re.match(r"^((?:19|20)\d{2})$", t)
    if m_yr:
        return int(m_yr.group(1)), 1
    return None


def _fmt_ym(ym: tuple[int, int] | None) -> str | None:
    if ym is None:
        return None
    return f"{ym[0]:04d}-{ym[1]:02d}"


def _months_between(start: tuple[int, int], end: tuple[int, int] | None) -> int:
    now = datetime.date.today()
    ey, em = end if end is not None else (now.year, now.month)
    diff = (ey - start[0]) * 12 + (em - start[1]) + 1
    return max(0, min(diff, 600))


def _compute_total_experience_years(entries: list[ExperienceEntry]) -> float:
    """Computes deduplicated total years of experience by merging overlapping date intervals."""
    if not entries:
        return 0.0
    now = datetime.date.today()
    now_ym = now.year * 12 + now.month
    intervals: list[tuple[int, int]] = []
    for e in entries:
        try:
            sy, sm = map(int, e.start_date.split("-"))
            s_idx = sy * 12 + sm
            if e.end_date:
                ey, em = map(int, e.end_date.split("-"))
                e_idx = ey * 12 + em
            else:
                e_idx = now_ym
            if e_idx >= s_idx:
                intervals.append((s_idx, e_idx))
        except Exception:
            continue

    if not intervals:
        return 0.0

    intervals.sort()
    merged: list[list[int]] = [[intervals[0][0], intervals[0][1]]]
    for s, e in intervals[1:]:
        if s <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])

    total_months = sum((e - s + 1) for s, e in merged)
    return round(total_months / 12.0, 1)


def _extract_email(text: str) -> str:
    m = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", text)
    return m.group(0) if m else ""


def _extract_phone(text: str) -> str | None:
    m = re.search(
        r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b|\+\d{1,3}[\s.-]?\d{8,12}\b",
        text,
    )
    if not m:
        return None
    val = m.group(0).strip()
    digits = re.sub(r"\D", "", val)
    return val if 7 <= len(digits) <= 15 else None


def _extract_linkedin(text: str) -> str | None:
    m = re.search(r"(?:https?://)?(?:www\.)?linkedin\.com/in/[A-Za-z0-9_-]+", text, re.IGNORECASE)
    if not m:
        return None
    url = m.group(0)
    return url if url.lower().startswith("http") else f"https://{url}"


def _extract_github(text: str) -> str | None:
    m = re.search(r"(?:https?://)?(?:www\.)?github\.com/[A-Za-z0-9_-]+", text, re.IGNORECASE)
    if not m:
        return None
    url = m.group(0)
    return url if url.lower().startswith("http") else f"https://{url}"


def _extract_name(lines: list[str]) -> str:
    for line in lines[:8]:
        cleaned = re.sub(r"\s+", " ", line).strip(" |•·-")
        if not cleaned or len(cleaned) < 3 or len(cleaned) > 60:
            continue
        lower = cleaned.lower()
        if lower in _HEADER_LOOKUP:
            continue
        if "@" in cleaned or "http" in lower or any(ch.isdigit() for ch in cleaned):
            continue
        # Reject lines with obvious contact labels or too many separators
        if cleaned.count("|") >= 2 or cleaned.count(",") >= 2:
            continue
        words = cleaned.split()
        if 1 <= len(words) <= 5 and all(any(c.isalpha() for c in w) for w in words):
            return cleaned
    return ""


def _split_sections(lines: list[str]) -> dict[str, list[str]]:
    sections: dict[str, list[str]] = {}
    current_section: str | None = None

    for line in lines:
        norm = re.sub(r"^[•\-–*#\s]+", "", line).strip(": \t-–—").lower()
        # Only treat short lines (<= 5 words) as section headers to avoid false triggers inside bullets
        if len(norm.split()) <= 5:
            matched_key = _HEADER_LOOKUP.get(norm)
            if not matched_key:
                for alias, key in _HEADER_LOOKUP.items():
                    if norm == alias or (len(norm) <= 32 and norm.startswith(alias + ":")):
                        matched_key = key
                        break
            if matched_key:
                current_section = matched_key
                sections.setdefault(current_section, [])
                continue

        if current_section is not None:
            sections[current_section].append(line)

    return sections


def _parse_skills_section(lines: list[str]) -> list[str]:
    tokens: list[str] = []
    for line in lines:
        # Remove category prefix like "Languages: Python, Go"
        if ":" in line and len(line.split(":", 1)[0]) <= 30:
            line = line.split(":", 1)[1]
        for part in re.split(r"[,•|;/\t]+", line):
            cleaned = part.strip(" •-–*()")
            if 1 < len(cleaned) <= 45:
                tokens.append(cleaned)
    return list(dict.fromkeys(tokens))


def _parse_experience(lines: list[str]) -> list[ExperienceEntry]:
    entries: list[ExperienceEntry] = []
    current: dict | None = None

    for line in lines:
        m_range = _DATE_RANGE_RE.search(line)
        if m_range:
            if current is not None:
                entries.append(_finalize_experience(current))

            start_ym = _parse_single_date(m_range.group(1))
            end_ym = _parse_single_date(m_range.group(2))
            remainder = _DATE_RANGE_RE.sub("", line).strip(" |•-–—(),")

            title = ""
            company = ""
            if remainder:
                # Patterns like "Senior Engineer — Acme Corp" or "Software Engineer at Acme"
                if " at " in remainder.lower():
                    parts = re.split(r"\s+at\s+", remainder, maxsplit=1, flags=re.IGNORECASE)
                    title = parts[0].strip(" ,|-–")
                    company = parts[1].strip(" ,|-–")
                elif any(sep in remainder for sep in (" | ", " - ", " – ", " — ", ", ")):
                    parts = re.split(r"\s+(?:\||-|–|—)\s+|,\s+", remainder, maxsplit=1)
                    title = parts[0].strip()
                    company = parts[1].strip() if len(parts) > 1 else ""
                else:
                    title = remainder

            start_str = _fmt_ym(start_ym) or "2000-01"
            end_str = _fmt_ym(end_ym)
            dur = _months_between(start_ym, end_ym) if start_ym else 0

            current = {
                "title": title,
                "company": company,
                "start_date": start_str,
                "end_date": end_str,
                "duration_months": dur,
                "bullets": [],
            }
        elif current is not None:
            is_bullet = line.startswith(("•", "-", "*", "–", "▪", "◦"))
            if not current["title"] and not is_bullet and len(line) <= 90:
                if " at " in line.lower():
                    p = re.split(r"\s+at\s+", line, maxsplit=1, flags=re.IGNORECASE)
                    current["title"] = p[0].strip()
                    current["company"] = p[1].strip()
                else:
                    current["title"] = line.strip()
            elif not current["company"] and not is_bullet and len(line) <= 90:
                current["company"] = line.strip()
            else:
                bullet = line.lstrip("•-*–▪◦ ").strip()
                if bullet:
                    current["bullets"].append(bullet)

    if current is not None:
        entries.append(_finalize_experience(current))
    return entries


def _finalize_experience(data: dict) -> ExperienceEntry:
    return ExperienceEntry(
        company=data["company"] or "Unspecified Company",
        title=data["title"] or "Unspecified Role",
        start_date=data["start_date"],
        end_date=data["end_date"],
        duration_months=data["duration_months"],
        bullets=data["bullets"],
    )


_DEGREE_RE = re.compile(
    r"\b(?:bachelor(?:'s)?|master(?:'s)?|ph\.?d\.?|doctorate|associate|mba|"
    r"b\.?s\.?c?\.?|m\.?s\.?c?\.?|b\.?a\.?|m\.?a\.?|b\.?tech|m\.?tech|b\.?e\.?|m\.?e\.?)\b",
    re.IGNORECASE,
)


def _parse_education(lines: list[str]) -> list[EducationEntry]:
    entries: list[EducationEntry] = []
    current: dict | None = None

    for line in lines:
        if _DEGREE_RE.search(line):
            if current:
                entries.append(EducationEntry(**current))
            yr_matches = re.findall(r"\b((?:19|20)\d{2})\b", line)
            grad_yr = int(yr_matches[-1]) if yr_matches else None
            gpa_match = re.search(r"(?:GPA|CGPA)[:\s]*(\d\.\d{1,2}(?:/\d+(?:\.\d+)?)?)", line, re.IGNORECASE)

            # Extract "in <Field>" if present
            field = ""
            m_field = re.search(r"\b(?:in|of)\s+([A-Za-z &/]+?)(?:\s*[|,(-]|$)", line, re.IGNORECASE)
            if m_field:
                field = m_field.group(1).strip()

            current = {
                "institution": "",
                "degree": re.sub(r"\b(?:19|20)\d{2}\b", "", line).strip(" ,|-–()"),
                "field": field,
                "graduation_year": grad_yr,
                "gpa": gpa_match.group(1) if gpa_match else None,
            }
        elif current is not None:
            if not current["institution"]:
                yr_matches = re.findall(r"\b((?:19|20)\d{2})\b", line)
                if yr_matches and not current["graduation_year"]:
                    current["graduation_year"] = int(yr_matches[-1])
                current["institution"] = re.sub(r"\b(?:19|20)\d{2}\b", "", line).strip(" ,|-–()")
            elif not current["field"] and "gpa" not in line.lower():
                current["field"] = line.strip()

    if current:
        entries.append(EducationEntry(**current))
    return entries


def _parse_projects(lines: list[str]) -> list[ProjectEntry]:
    projects: list[ProjectEntry] = []
    current: dict | None = None

    for line in lines:
        is_bullet = line.startswith(("•", "-", "*", "–", "▪", "◦"))
        if not is_bullet and len(line) <= 100 and (
            "|" in line or "—" in line or "–" in line or ":" in line or (current is None) or len(current["bullets"]) > 0
        ):
            if current is not None:
                projects.append(_finalize_project(current))
            parts = re.split(r"\s*(?:\||—|–|:)\s*", line, maxsplit=1)
            name = parts[0].strip()
            desc = parts[1].strip() if len(parts) > 1 else ""
            techs, _ = extract_skills_from_text(line)
            current = {"name": name, "description": desc, "technologies": techs, "bullets": []}
        elif current is not None:
            bullet = line.lstrip("•-*–▪◦ ").strip()
            if bullet:
                current["bullets"].append(bullet)
                techs, _ = extract_skills_from_text(bullet)
                for t in techs:
                    if t not in current["technologies"]:
                        current["technologies"].append(t)
        else:
            techs, _ = extract_skills_from_text(line)
            current = {"name": line[:80], "description": line, "technologies": techs, "bullets": []}

    if current is not None:
        projects.append(_finalize_project(current))
    return projects


def _finalize_project(data: dict) -> ProjectEntry:
    desc = data["description"] or (" ".join(data["bullets"][:2]) if data["bullets"] else "")
    return ProjectEntry(
        name=data["name"],
        description=desc[:400],
        technologies=data["technologies"],
        bullets=data["bullets"],
    )


def _parse_list_items(lines: list[str]) -> list[str]:
    return [
        line.lstrip("•-*–▪◦ ").strip()
        for line in lines
        if line.lstrip("•-*–▪◦ ").strip()
    ]


def parse_resume_document(doc: ExtractedDocument) -> ParsedResume:
    """Builds a structured ParsedResume from an ExtractedDocument."""
    raw_text = doc.raw_text
    lines = [ln.strip() for ln in raw_text.split("\n") if ln.strip()]

    name = _extract_name(lines)
    email = _extract_email(raw_text)
    phone = _extract_phone(raw_text)
    linkedin = _extract_linkedin(raw_text)
    github = _extract_github(raw_text)

    sections = _split_sections(lines)

    summary_lines = sections.get("summary", [])
    summary = " ".join(summary_lines).strip() if summary_lines else None

    explicit_skill_tokens = _parse_skills_section(sections.get("skills", []))
    normalized_skills, categorized = extract_skills_from_text(
        raw_text, extra_candidates=explicit_skill_tokens
    )

    experience = _parse_experience(sections.get("experience", []))
    education = _parse_education(sections.get("education", []))
    projects = _parse_projects(sections.get("projects", []))
    certifications = _parse_list_items(sections.get("certifications", []))
    achievements = _parse_list_items(sections.get("achievements", []))
    total_experience = _compute_total_experience_years(experience)

    layout = doc.layout.model_copy(
        update={"detected_sections": list(sections.keys())}
    )

    return ParsedResume(
        full_name=name,
        name=name,
        email=email,
        phone=phone,
        linkedin=linkedin,
        github=github,
        summary=summary,
        skills=normalized_skills,
        categorized_skills=categorized,
        experience=experience,
        education=education,
        projects=projects,
        certifications=certifications,
        achievements=achievements,
        total_experience=total_experience,
        layout_metadata=layout,
        raw_text=raw_text[:50_000],
    )


def parse_resume_text(raw_text: str, layout: LayoutMetadata | None = None) -> ParsedResume:
    """Convenience entrypoint when raw text is already extracted."""
    # Insert line breaks before common inline-glued headers (e.g. "SummaryRecent", "ExperienceSoftware")
    unglued = re.sub(
        r"\b(Professional Summary|Work Experience|Technical Skills|Summary|Skills|Experience|Education|Projects|Certifications|Achievements)(?=[A-Z0-9])",
        r"\n\1\n",
        raw_text,
    )
    cleaned = normalize_extracted_text(unglued)
    words = [w for w in cleaned.split() if w]
    meta = layout or LayoutMetadata(
        file_type="txt",
        page_count=1,
        word_count=len(words),
        char_count=len(cleaned),
    )
    return parse_resume_document(ExtractedDocument(raw_text=cleaned, layout=meta))
