"""NLP-powered skill extraction and job requirement parser using spaCy + taxonomy."""

from __future__ import annotations

import logging
import re
from functools import lru_cache
from typing import Iterable

import spacy
from spacy.matcher import PhraseMatcher

from config import settings
from schemas import CategorizedSkills, JobRequirements
from skill_extraction.taxonomy import (
    ALIAS_LOOKUP,
    SKILL_TAXONOMY,
    STRICT_SHORT_TOKENS,
    SkillCategory,
)

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def get_nlp() -> spacy.language.Language:
    """Loads spaCy English pipeline if available, otherwise falls back to blank English."""
    try:
        return spacy.load(settings.spacy_model_name, disable=["ner"])
    except Exception:
        logger.warning(
            "spaCy model '%s' not found locally; using spacy.blank('en') tokenizer.",
            settings.spacy_model_name,
        )
        nlp = spacy.blank("en")
        if "sentencizer" not in nlp.pipe_names:
            nlp.add_pipe("sentencizer")
        return nlp


@lru_cache(maxsize=1)
def _get_phrase_matcher() -> tuple[spacy.language.Language, PhraseMatcher]:
    nlp = get_nlp()
    matcher = PhraseMatcher(nlp.vocab, attr="LOWER")

    # Skip ultra-ambiguous 1-2 char aliases from PhraseMatcher; handle with regex
    ambiguous = {"c", "r", "go", "ts", "js", "py", "tf", "ml", "sh"}
    patterns_by_canonical: dict[str, list] = {}
    for canonical, (_, aliases) in SKILL_TAXONOMY.items():
        valid_aliases = [
            a for a in aliases
            if a.lower() not in ambiguous and len(a) >= 2
        ]
        if canonical.lower() not in ambiguous and len(canonical) >= 2:
            valid_aliases.append(canonical)
        if valid_aliases:
            docs = [nlp.make_doc(alias) for alias in set(valid_aliases)]
            patterns_by_canonical[canonical] = docs

    for canonical, docs in patterns_by_canonical.items():
        matcher.add(canonical, docs)

    return nlp, matcher


# Safe regex patterns for symbol-heavy or short skills that tokenizers split awkwardly
_SYMBOL_SKILL_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("C++", re.compile(r"(?<![A-Za-z0-9_])C\+\+(?![A-Za-z0-9_])", re.IGNORECASE)),
    ("C#", re.compile(r"(?<![A-Za-z0-9_])C#(?![A-Za-z0-9_])", re.IGNORECASE)),
    (".NET", re.compile(r"(?<![A-Za-z0-9_])\.NET(?:\s*Core)?(?![A-Za-z0-9_])", re.IGNORECASE)),
    ("Node.js", re.compile(r"\bNode\.?js\b", re.IGNORECASE)),
    ("Next.js", re.compile(r"\bNext\.?js\b", re.IGNORECASE)),
    ("Vue.js", re.compile(r"\bVue\.?js\b", re.IGNORECASE)),
    ("React", re.compile(r"\bReact(?:\.?js)?\b", re.IGNORECASE)),
    ("Express.js", re.compile(r"\bExpress(?:\.?js)\b", re.IGNORECASE)),
    ("CI/CD", re.compile(r"\bCI\s*/\s*CD\b", re.IGNORECASE)),
    ("UI/UX", re.compile(r"\bUI\s*/\s*UX\b", re.IGNORECASE)),
    ("A/B Testing", re.compile(r"\bA\s*/\s*B\s+testing\b", re.IGNORECASE)),
    ("Scikit-learn", re.compile(r"\bscikit[-\s]?learn\b|\bsklearn\b", re.IGNORECASE)),
    ("ML", re.compile(r"\bML\b")),
    ("NLP", re.compile(r"\bNLP\b")),
    ("SQL", re.compile(r"\bSQL\b", re.IGNORECASE)),
    ("TypeScript", re.compile(r"\bTypeScript\b", re.IGNORECASE)),
    ("JavaScript", re.compile(r"\bJavaScript\b", re.IGNORECASE)),
]


def normalize_skill_name(raw_skill: str) -> str | None:
    """Maps a raw skill token/phrase to its canonical taxonomy name if recognized."""
    cleaned = re.sub(r"\s+", " ", raw_skill.strip(" •-*–()[]{}:;,.")).lower()
    if not cleaned:
        return None
    if cleaned in ALIAS_LOOKUP:
        return ALIAS_LOOKUP[cleaned][0]
    return None


def categorize_skills(skills: Iterable[str]) -> CategorizedSkills:
    """Groups canonical skill names into the 7 taxonomy categories."""
    buckets: dict[SkillCategory, list[str]] = {
        "programming_languages": [],
        "frameworks": [],
        "databases": [],
        "cloud": [],
        "tools": [],
        "soft_skills": [],
        "domain_skills": [],
    }
    seen: set[str] = set()
    for skill in skills:
        if skill in seen:
            continue
        seen.add(skill)
        entry = SKILL_TAXONOMY.get(skill)
        if entry:
            buckets[entry[0]].append(skill)
        else:
            buckets["domain_skills"].append(skill)
    return CategorizedSkills(**buckets)


def extract_skills_from_text(text: str, extra_candidates: Iterable[str] | None = None) -> tuple[list[str], CategorizedSkills]:
    """
    Extracts and normalizes canonical skills from arbitrary text using:
      1. spaCy PhraseMatcher over curated aliases
      2. Boundary-safe symbol/short-token regexes (C++, C#, .NET, Go, C, R, CI/CD)
      3. Optional candidate tokens from an explicit Skills section
    """
    if not text or not text.strip():
        return [], CategorizedSkills()

    found_order: list[str] = []
    seen: set[str] = set()

    def _add(canonical: str) -> None:
        if canonical not in seen:
            seen.add(canonical)
            found_order.append(canonical)

    nlp, matcher = _get_phrase_matcher()
    # PhraseMatcher only needs tokenization; make_doc skips full tagger/parser overhead (~20x faster).
    doc = nlp.make_doc(text[:100_000])
    matches = matcher(doc)

    # Sort matches by token start so output preserves reading order
    matches_sorted = sorted(matches, key=lambda m: (m[1], -(m[2] - m[1])))
    for match_id, start, end in matches_sorted:
        canonical = nlp.vocab.strings[match_id]
        span_text = doc[start:end].text
        # Guard against "Java" matching inside "JavaScript" (tokenizer handles this,
        # but double check hyphenated/dot cases)
        if canonical == "Java" and span_text.lower() != "java":
            continue
        _add(canonical)

    # Symbol / short-token regex checks
    for canonical, pattern in _SYMBOL_SKILL_PATTERNS:
        if pattern.search(text):
            mapped = ALIAS_LOOKUP.get(canonical.lower(), (canonical, "domain_skills"))[0]
            _add(mapped)

    for canonical, raw_pattern in STRICT_SHORT_TOKENS.items():
        if re.search(raw_pattern, text):
            # Additional context check for single-letter 'C' and 'R' to avoid false positives
            # like "R&D", "C-level", "Grade C"
            if canonical == "C":
                if re.search(r"(?<![A-Za-z0-9_])C(?:\s*/\s*C\+\+|\s+programming|\s+language|,\s*(?:C\+\+|Python|Java|Go|Rust))", text):
                    _add("C")
            elif canonical == "R":
                if re.search(r"(?<![A-Za-z0-9_])R(?:\s+programming|\s+language|,\s*(?:Python|SQL|SAS|MATLAB|Stata)|(?:\s*&\s*|\s+and\s+)Python)", text):
                    _add("R")
            else:
                _add(canonical)

    # Normalize explicit candidates from parsed skills list if provided
    if extra_candidates:
        for cand in extra_candidates:
            norm = normalize_skill_name(cand)
            if norm:
                _add(norm)

    categorized = categorize_skills(found_order)
    return found_order, categorized


_PREFERRED_CUES = re.compile(
    r"\b(?:preferred|nice to have|nice-to-have|bonus|plus|desirable|optional|good to have|ideally|advantageous)\b",
    re.IGNORECASE,
)
_REQUIRED_CUES = re.compile(
    r"\b(?:required|requirements|must have|must-have|minimum qualifications|basic qualifications|essential|mandatory|you have|what you bring|who you are|responsibilities)\b",
    re.IGNORECASE,
)

_YEARS_PATTERN = re.compile(
    r"(\d{1,2})\s*(?:\+|plus|\s*-\s*\d{1,2}|\s*to\s*\d{1,2})?\s+years?\s+(?:of\s+)?(?:professional\s+|industry\s+|relevant\s+|hands-on\s+)?experience",
    re.IGNORECASE,
)

_DEGREE_REQ_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Bachelor's Degree", re.compile(r"\b(?:bachelor'?s|b\.?s\.?|b\.?tech|b\.?e\.?|undergraduate degree)\b", re.IGNORECASE)),
    ("Master's Degree", re.compile(r"\b(?:master'?s|m\.?s\.?|m\.?tech|mba|graduate degree)\b", re.IGNORECASE)),
    ("PhD / Doctorate", re.compile(r"\b(?:ph\.?d\.?|doctorate)\b", re.IGNORECASE)),
]


def extract_job_requirements(job_description: str, job_title: str = "") -> JobRequirements:
    """
    Parses a job description into structured required vs preferred skills,
    minimum years of experience, education requirements, and seniority level.
    """
    combined = f"{job_title}\n{job_description}".strip()
    lines = [ln.strip() for ln in job_description.splitlines() if ln.strip()]

    required_lines: list[str] = []
    preferred_lines: list[str] = []
    current_bucket: str = "required"

    for line in lines:
        if _PREFERRED_CUES.search(line) and len(line) < 90:
            current_bucket = "preferred"
        elif _REQUIRED_CUES.search(line) and len(line) < 90:
            current_bucket = "required"

        # Inline preferred cue in a sentence/bullet
        if _PREFERRED_CUES.search(line):
            preferred_lines.append(line)
        elif current_bucket == "preferred":
            preferred_lines.append(line)
        else:
            required_lines.append(line)

    req_text = f"{job_title}\n" + "\n".join(required_lines)
    pref_text = "\n".join(preferred_lines)

    req_skills, _ = extract_skills_from_text(req_text)
    pref_skills_raw, _ = extract_skills_from_text(pref_text)
    pref_skills = [s for s in pref_skills_raw if s not in req_skills]

    all_skills, categorized = extract_skills_from_text(combined)
    # Ensure every extracted skill is accounted for
    for s in all_skills:
        if s not in req_skills and s not in pref_skills:
            req_skills.append(s)

    # Extract minimum years of experience
    years_matches = [int(m.group(1)) for m in _YEARS_PATTERN.finditer(job_description)]
    # Filter absurd numbers like "2024" or > 25 years
    valid_years = [y for y in years_matches if 0 < y <= 20]
    min_years = float(min(valid_years)) if valid_years else None

    # Infer experience level
    title_lower = job_title.lower()
    desc_lower = job_description.lower()
    if any(k in title_lower for k in ("principal", "staff", "lead", "architect", "director")):
        exp_level = "lead"
    elif any(k in title_lower for k in ("senior", "sr.", "sr ")):
        exp_level = "senior"
    elif any(k in title_lower for k in ("intern", "junior", "jr.", "entry", "graduate", "associate")):
        exp_level = "entry"
    elif min_years is not None:
        if min_years >= 5:
            exp_level = "senior"
        elif min_years >= 2:
            exp_level = "mid"
        else:
            exp_level = "entry"
    elif "senior" in desc_lower:
        exp_level = "senior"
    else:
        exp_level = "mid"

    edu_reqs = [label for label, pat in _DEGREE_REQ_PATTERNS if pat.search(job_description)]

    # Extract key noun-chunk / technical phrases using spaCy
    nlp = get_nlp()
    doc = nlp(job_description[:4_000])
    phrases: list[str] = []
    if doc.has_annotation("DEP"):
        for chunk in doc.noun_chunks:
            txt = re.sub(r"\s+", " ", chunk.text.strip())
            if 4 <= len(txt) <= 45 and any(c.isalpha() for c in txt):
                phrases.append(txt)
    key_phrases = list(dict.fromkeys(phrases))[:20]

    return JobRequirements(
        title=job_title.strip(),
        required_skills=req_skills,
        preferred_skills=pref_skills,
        all_skills=all_skills,
        categorized_skills=categorized,
        min_years_experience=min_years,
        education_requirements=edu_reqs,
        experience_level=exp_level,
        key_phrases=key_phrases,
    )
