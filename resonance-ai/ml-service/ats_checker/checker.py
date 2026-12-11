"""Dedicated ATS Compatibility Checker (separate from ML job-suitability prediction)."""

from __future__ import annotations

import re

from schemas import ATSCheckItem, ATSReport, JobRequirements, ParsedResume

_STANDARD_FONT_FAMILIES = {
    "arial",
    "calibri",
    "cambria",
    "garamond",
    "georgia",
    "helvetica",
    "inter",
    "lato",
    "roboto",
    "times",
    "times new roman",
    "trebuchet",
    "verdana",
    "sans",
    "serif",
}


def evaluate_ats_compatibility(
    parsed: ParsedResume,
    job_reqs: JobRequirements | None = None,
) -> ATSReport:
    """
    Evaluates resume parsing & ATS compatibility across 7 objective dimensions:
      1. Contact information completeness (15 pts)
      2. Standard section structure & heading recognition (20 pts)
      3. Layout simplicity — tables & multi-column risk (15 pts)
      4. File readability / OCR / text density (15 pts)
      5. Formatting consistency & length (10 pts)
      6. Font & symbol cleanliness (10 pts)
      7. Job keyword alignment (15 pts)
    """
    checks: list[ATSCheckItem] = []
    formatting_issues: list[str] = []
    suggestions: list[str] = []

    layout = parsed.layout_metadata
    detected = set(layout.detected_sections)

    # ── 1. Contact Information (15 pts) ──────────────────────────────────────
    contact_pts = 0.0
    missing_contact: list[str] = []
    if parsed.email:
        contact_pts += 6.0
    else:
        missing_contact.append("email")
    if parsed.phone:
        contact_pts += 4.0
    else:
        missing_contact.append("phone number")
    if parsed.name or parsed.full_name:
        contact_pts += 3.0
    else:
        missing_contact.append("candidate name")
    if parsed.linkedin or parsed.github:
        contact_pts += 2.0

    contact_status = "pass" if contact_pts >= 13 else ("warn" if contact_pts >= 9 else "fail")
    checks.append(
        ATSCheckItem(
            name="Contact Information",
            status=contact_status,
            score=round(contact_pts, 1),
            max_score=15.0,
            detail=(
                "All essential contact fields detected."
                if not missing_contact
                else f"Missing or unparsed contact fields: {', '.join(missing_contact)}."
            ),
        )
    )
    if missing_contact:
        suggestions.append(
            f"Include clear plain-text {', '.join(missing_contact)} in the main document body (avoid placing contact info inside images)."
        )

    # ── 2. Section Structure & Headings (20 pts) ─────────────────────────────
    core_sections = ["experience", "education", "skills"]
    optional_sections = ["summary", "projects", "certifications"]
    missing_sections = [s for s in core_sections if s not in detected]

    sec_pts = 0.0
    for s in core_sections:
        if s in detected:
            sec_pts += 5.0
    for s in optional_sections:
        if s in detected:
            sec_pts += 1.67
    sec_pts = min(20.0, round(sec_pts, 1))

    sec_status = "pass" if not missing_sections else ("warn" if len(missing_sections) == 1 else "fail")
    checks.append(
        ATSCheckItem(
            name="Section Heading Recognition",
            status=sec_status,
            score=sec_pts,
            max_score=20.0,
            detail=(
                f"Recognized sections: {', '.join(sorted(detected)) or 'none'}."
                + (f" Missing core sections: {', '.join(missing_sections)}." if missing_sections else "")
            ),
        )
    )
    if missing_sections:
        suggestions.append(
            f"Add standard section headings for: {', '.join(s.title() for s in missing_sections)}."
        )

    # ── 3. Layout Simplicity: Tables & Columns (15 pts) ──────────────────────
    layout_pts = 15.0
    if layout.has_tables:
        layout_pts -= 6.0
        formatting_issues.append(
            f"Detected {max(layout.table_count, 1)} table/textbox container(s) that older ATS parsers may linearize out of order."
        )
        suggestions.append(
            "Avoid complex layout tables or floating text boxes; use standard single-column paragraphs with bullet lists."
        )
    if layout.has_multi_column:
        layout_pts -= 5.0
        formatting_issues.append(
            "Multi-column layout detected; some legacy ATS extractors scramble left/right column text."
        )
        suggestions.append(
            "Consider a clean single-column resume layout to ensure reliable reading-order extraction across ATS systems."
        )
    layout_pts = max(0.0, layout_pts)
    layout_status = "pass" if layout_pts >= 13 else ("warn" if layout_pts >= 8 else "fail")
    checks.append(
        ATSCheckItem(
            name="Layout & Parsing Structure",
            status=layout_status,
            score=layout_pts,
            max_score=15.0,
            detail=(
                "Clean single-column structure without parsing-risk tables."
                if layout_pts == 15.0
                else "Layout contains tables, textboxes, or multi-column blocks."
            ),
        )
    )

    # ── 4. File Readability & Scanned PDF Detection (15 pts) ─────────────────
    read_pts = 15.0
    if layout.is_scanned_pdf and not layout.ocr_used:
        read_pts = 2.0
        formatting_issues.append("Scanned/image-only PDF detected with minimal selectable text.")
        suggestions.append("Export your resume as a text-selectable PDF or DOCX rather than a scanned image.")
    elif layout.is_scanned_pdf and layout.ocr_used:
        read_pts = 9.0
        formatting_issues.append("PDF required OCR fallback; native text PDF/DOCX is much safer for ATS.")
        suggestions.append("Re-export from Word/Google Docs as a native text PDF instead of an image-based PDF.")
    elif layout.word_count < 120:
        read_pts = 6.0
        formatting_issues.append(f"Very low extracted word count ({layout.word_count} words).")
        suggestions.append("Ensure resume content is selectable text and sufficiently detailed (typically 300–800 words).")

    read_status = "pass" if read_pts >= 13 else ("warn" if read_pts >= 8 else "fail")
    checks.append(
        ATSCheckItem(
            name="Text Readability & Extraction",
            status=read_status,
            score=read_pts,
            max_score=15.0,
            detail=f"Extracted {layout.word_count} words across {layout.page_count} page(s).",
        )
    )

    # ── 5. Formatting Consistency & Length (10 pts) ──────────────────────────
    len_pts = 10.0
    if layout.page_count > 3:
        len_pts -= 4.0
        formatting_issues.append(f"Resume spans {layout.page_count} pages (typically 1–2 pages is recommended).")
        suggestions.append("Condense older or less relevant details to fit cleanly within 1–2 pages.")
    if layout.word_count > 1400:
        len_pts -= 2.0
    if parsed.experience and sum(len(e.bullets) for e in parsed.experience) == 0:
        len_pts -= 3.0
        formatting_issues.append("Experience entries lack clear bullet points.")
        suggestions.append("Use concise bullet points starting with action verbs and measurable results under each role.")
    len_pts = max(0.0, len_pts)
    checks.append(
        ATSCheckItem(
            name="Formatting Consistency & Length",
            status="pass" if len_pts >= 8 else ("warn" if len_pts >= 5 else "fail"),
            score=len_pts,
            max_score=10.0,
            detail=f"{layout.page_count} page(s), {len(parsed.experience)} experience role(s) parsed.",
        )
    )

    # ── 6. Fonts & Special Characters (10 pts) ───────────────────────────────
    font_pts = 10.0
    unusual_chars = len(re.findall(r"[^\x00-\x7F•–—·’‘“”]", parsed.raw_text))
    if unusual_chars > 25:
        font_pts -= 4.0
        formatting_issues.append("High number of non-standard symbols or icon glyphs detected.")
        suggestions.append("Replace decorative icons, star ratings, or custom glyphs with standard text bullets.")

    if layout.font_names:
        non_std = [
            f for f in layout.font_names
            if not any(std in f.lower() for std in _STANDARD_FONT_FAMILIES)
        ]
        if len(non_std) > 3:
            font_pts -= 2.0
            formatting_issues.append(f"Multiple custom/non-standard fonts detected ({', '.join(non_std[:3])}).")

    font_pts = max(0.0, font_pts)
    checks.append(
        ATSCheckItem(
            name="Fonts & Symbol Cleanliness",
            status="pass" if font_pts >= 8 else "warn",
            score=font_pts,
            max_score=10.0,
            detail=(
                "Standard readable fonts and clean character encoding."
                if font_pts >= 8
                else "Contains non-standard glyphs or uncommon font embeddings."
            ),
        )
    )

    # ── 7. Job Keyword Alignment (15 pts) ────────────────────────────────────
    matched_kw: list[str] = []
    missing_kw: list[str] = []
    kw_pct = 100.0
    kw_pts = 15.0

    if job_reqs and job_reqs.all_skills:
        resume_skill_set = {s.lower() for s in parsed.skills}
        raw_lower = parsed.raw_text.lower()
        for kw in job_reqs.all_skills:
            if kw.lower() in resume_skill_set or re.search(rf"\b{re.escape(kw.lower())}\b", raw_lower):
                matched_kw.append(kw)
            else:
                missing_kw.append(kw)
        kw_pct = round((len(matched_kw) / max(len(job_reqs.all_skills), 1)) * 100.0, 1)
        kw_pts = round(15.0 * (len(matched_kw) / max(len(job_reqs.all_skills), 1)), 1)
        if missing_kw:
            suggestions.append(
                f"Incorporate missing job keywords where truthful to your experience: {', '.join(missing_kw[:6])}."
            )
    else:
        kw_pct = 0.0
        kw_pts = round(min(15.0, (len(parsed.skills) / 10.0) * 15.0), 1)

    checks.append(
        ATSCheckItem(
            name="Keyword Alignment",
            status="pass" if kw_pts >= 10 else ("warn" if kw_pts >= 6 else "fail"),
            score=kw_pts,
            max_score=15.0,
            detail=(
                f"{len(matched_kw)}/{len(matched_kw) + len(missing_kw)} target job skills found in resume ({kw_pct}%)."
                if job_reqs and job_reqs.all_skills
                else f"{len(parsed.skills)} normalized skills detected (provide a job description for keyword alignment)."
            ),
        )
    )

    total_score = round(min(100.0, sum(c.score for c in checks)), 1)
    if not suggestions:
        suggestions.append("Resume structure and readability align well with common ATS parsing practices.")

    return ATSReport(
        ats_score=total_score,
        checks=checks,
        detected_sections=sorted(detected),
        missing_sections=missing_sections,
        formatting_issues=formatting_issues,
        keyword_alignment_pct=kw_pct,
        matched_keywords=matched_kw,
        missing_keywords=missing_kw,
        suggestions=suggestions,
    )
