"""Feature engineering for resume-job compatibility ML scoring."""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass

import numpy as np
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS

from embeddings.encoder import (
    build_job_section_texts,
    build_resume_section_texts,
    cosine_similarity,
    encode_texts,
)
from schemas import FeatureVector, JobRequirements, ParsedResume
from skill_extraction.taxonomy import get_related_skills

FEATURE_NAMES: list[str] = [
    "required_skill_coverage",
    "preferred_skill_coverage",
    "semantic_similarity",
    "skills_semantic_similarity",
    "experience_relevance",
    "education_relevance",
    "project_relevance",
    "qualification_coverage",
    "experience_years_ratio",
    "title_similarity",
    "lexical_similarity",
    "jd_keyword_recall",
]

FEATURE_LABELS: dict[str, str] = {
    "required_skill_coverage": "Required Skill Coverage",
    "preferred_skill_coverage": "Preferred Skill Coverage",
    "semantic_similarity": "Overall Semantic Similarity",
    "skills_semantic_similarity": "Skills Semantic Alignment",
    "experience_relevance": "Work Experience Relevance",
    "education_relevance": "Education Match",
    "project_relevance": "Project Relevance",
    "qualification_coverage": "Qualification Coverage",
    "experience_years_ratio": "Years of Experience Fit",
    "title_similarity": "Role Title Alignment",
    "lexical_similarity": "Domain Terminology Cosine Match",
    "jd_keyword_recall": "Job Keyword Recall",
}


@dataclass
class ComputedMatchSignals:
    features: FeatureVector
    matching_skills: list[str]
    partial_skills: list[str]
    missing_skills: list[str]
    preferred_matching_skills: list[str]
    preferred_missing_skills: list[str]
    skill_match_pct: float
    experience_match_pct: float
    project_relevance_pct: float
    education_match_pct: float


_DEGREE_LEVEL_MAP: list[tuple[int, re.Pattern[str]]] = [
    (3, re.compile(r"\b(?:ph\.?d\.?|doctorate)\b", re.IGNORECASE)),
    (2, re.compile(r"\b(?:master(?:'s)?|m\.?s\.?c?|m\.?tech|mba|graduate)\b", re.IGNORECASE)),
    (1, re.compile(r"\b(?:bachelor(?:'s)?|b\.?s\.?c?|b\.?tech|b\.?e\.?|b\.?a\.?|undergraduate)\b", re.IGNORECASE)),
]


def _max_degree_level(texts: list[str]) -> int:
    combined = " ".join(texts)
    for level, pat in _DEGREE_LEVEL_MAP:
        if pat.search(combined):
            return level
    return 0


def compute_match_signals(
    parsed: ParsedResume,
    job_title: str,
    job_description: str,
    job_reqs: JobRequirements,
    precomputed_resume_vecs: dict[str, np.ndarray] | None = None,
    precomputed_job_vecs: dict[str, np.ndarray] | None = None,
) -> ComputedMatchSignals:
    """
    Computes deterministic, leak-free features and skill breakdown for a (resume, job) pair.
    """
    resume_skills_set = set(parsed.skills)
    req_skills = job_reqs.required_skills or job_reqs.all_skills
    pref_skills = job_reqs.preferred_skills

    # ── 1. Exact vs partial vs missing required skills ───────────────────────
    matching_skills: list[str] = []
    partial_skills: list[str] = []
    missing_skills: list[str] = []

    req_credit = 0.0
    for skill in req_skills:
        if skill in resume_skills_set:
            matching_skills.append(skill)
            req_credit += 1.0
        else:
            missing_skills.append(skill)
            related = get_related_skills(skill)
            if related & resume_skills_set:
                partial_skills.append(skill)
                req_credit += 0.35

    required_skill_coverage = (
        round(min(1.0, req_credit / len(req_skills)), 4)
        if req_skills
        else 0.5
    )

    # ── 2. Preferred skills ──────────────────────────────────────────────────
    pref_match: list[str] = []
    pref_miss: list[str] = []
    for skill in pref_skills:
        if skill in resume_skills_set:
            pref_match.append(skill)
        else:
            pref_miss.append(skill)

    preferred_skill_coverage = (
        round(len(pref_match) / len(pref_skills), 4)
        if pref_skills
        else required_skill_coverage
    )

    # ── 3. Semantic embeddings (Sentence Transformers) ───────────────────────
    r_texts = build_resume_section_texts(parsed)
    j_texts = build_job_section_texts(job_title, job_description, job_reqs)

    if precomputed_resume_vecs is None or precomputed_job_vecs is None:
        # Batch encode all non-empty texts in one forward pass
        keys_to_encode: list[tuple[str, str, str]] = []
        texts_to_encode: list[str] = []
        for k, val in r_texts.items():
            if val:
                keys_to_encode.append(("r", k, val))
                texts_to_encode.append(val)
        for k, val in j_texts.items():
            if val:
                keys_to_encode.append(("j", k, val))
                texts_to_encode.append(val)

        vecs = encode_texts(texts_to_encode)
        r_vecs: dict[str, np.ndarray] = {}
        j_vecs: dict[str, np.ndarray] = {}
        for idx, (kind, k, _) in enumerate(keys_to_encode):
            if kind == "r":
                r_vecs[k] = vecs[idx]
            else:
                j_vecs[k] = vecs[idx]
    else:
        r_vecs = precomputed_resume_vecs
        j_vecs = precomputed_job_vecs

    semantic_similarity = round(
        cosine_similarity(r_vecs.get("full", np.array([])), j_vecs.get("full", np.array([]))),
        4,
    )
    skills_semantic_similarity = round(
        cosine_similarity(r_vecs.get("skills", np.array([])), j_vecs.get("skills", np.array([]))),
        4,
    )

    # Experience relevance: semantic alignment of experience (or full text fallback if unsectioned)
    if "experience" in r_vecs:
        exp_sim = cosine_similarity(r_vecs["experience"], j_vecs.get("full", np.array([])))
    else:
        exp_sim = semantic_similarity * 0.65

    # Experience years compatibility
    if job_reqs.min_years_experience and job_reqs.min_years_experience > 0:
        if parsed.total_experience > 0:
            years_ratio = min(1.0, parsed.total_experience / job_reqs.min_years_experience)
        else:
            # Estimate conservatively from count of experience entries if dates failed
            est_years = len(parsed.experience) * 1.5
            years_ratio = min(1.0, est_years / job_reqs.min_years_experience) if est_years > 0 else 0.15
    else:
        if parsed.total_experience >= 2.0:
            years_ratio = 1.0
        elif parsed.total_experience > 0:
            years_ratio = 0.75
        elif len(parsed.experience) > 0:
            years_ratio = 0.65
        else:
            years_ratio = 0.35
    years_ratio = round(float(years_ratio), 4)

    experience_relevance = round(min(1.0, 0.70 * exp_sim + 0.30 * years_ratio), 4)

    # Project relevance
    if "projects" in r_vecs:
        proj_sim = cosine_similarity(r_vecs["projects"], j_vecs.get("full", np.array([])))
        proj_skill_overlap = 0.0
        if req_skills and parsed.projects:
            proj_skills = {t for p in parsed.projects for t in p.technologies}
            proj_skill_overlap = len(proj_skills & set(req_skills)) / len(req_skills)
        project_relevance = round(min(1.0, 0.75 * proj_sim + 0.25 * proj_skill_overlap), 4)
    else:
        # No dedicated Projects section: measure practical project/build evidence inside experience
        project_relevance = round(min(1.0, exp_sim * 0.8), 4)

    # Education relevance
    cand_deg_lvl = _max_degree_level(
        [f"{ed.degree} {ed.field} {ed.institution}" for ed in parsed.education]
        or [parsed.raw_text[:2000]]
    )
    req_deg_lvl = _max_degree_level(job_reqs.education_requirements)

    if req_deg_lvl == 0:
        deg_score = 1.0 if cand_deg_lvl >= 1 else 0.70
    elif cand_deg_lvl >= req_deg_lvl:
        deg_score = 1.0
    elif cand_deg_lvl == req_deg_lvl - 1 and cand_deg_lvl > 0:
        deg_score = 0.75
    else:
        deg_score = 0.35

    edu_sem = (
        cosine_similarity(r_vecs["education"], j_vecs.get("education", np.array([])))
        if "education" in r_vecs and "education" in j_vecs
        else 0.5
    )
    education_relevance = round(min(1.0, 0.70 * deg_score + 0.30 * edu_sem), 4)

    # Qualification coverage (degree + required skills + certs bonus)
    cert_bonus = min(0.10, 0.03 * len(parsed.certifications))
    qualification_coverage = round(
        min(1.0, 0.65 * required_skill_coverage + 0.25 * education_relevance + 0.10 * preferred_skill_coverage + cert_bonus),
        4,
    )

    # Title similarity
    if "titles" in r_vecs and "title" in j_vecs:
        title_similarity = round(cosine_similarity(r_vecs["titles"], j_vecs["title"]), 4)
    else:
        title_similarity = round(semantic_similarity * 0.8, 4)

    # Pure stateless lexical TF-cosine & JD keyword recall (captures domain terms outside IT taxonomy)
    r_tokens = [
        t for t in re.findall(r"[a-z0-9][a-z0-9+#.-]{1,}", (parsed.raw_text or r_texts["full"]).lower())
        if t not in ENGLISH_STOP_WORDS and not t.isdigit()
    ]
    j_tokens = [
        t for t in re.findall(r"[a-z0-9][a-z0-9+#.-]{1,}", f"{job_title} {job_description}".lower())
        if t not in ENGLISH_STOP_WORDS and not t.isdigit()
    ]
    if r_tokens and j_tokens:
        c_r = Counter(r_tokens)
        c_j = Counter(j_tokens)
        common_keys = set(c_r.keys()) & set(c_j.keys())
        dot = sum(math.sqrt(c_r[k] * c_j[k]) for k in common_keys)
        norm_r = math.sqrt(sum(v for v in c_r.values()))
        norm_j = math.sqrt(sum(v for v in c_j.values()))
        lexical_similarity = round(min(1.0, dot / max(norm_r * norm_j, 1e-9)), 4)
        uniq_j = set(c_j.keys())
        jd_keyword_recall = round(len(common_keys) / max(len(uniq_j), 1), 4)
    else:
        lexical_similarity = 0.0
        jd_keyword_recall = 0.0

    fv = FeatureVector(
        required_skill_coverage=required_skill_coverage,
        preferred_skill_coverage=preferred_skill_coverage,
        semantic_similarity=semantic_similarity,
        skills_semantic_similarity=skills_semantic_similarity,
        experience_relevance=experience_relevance,
        education_relevance=education_relevance,
        project_relevance=project_relevance,
        qualification_coverage=qualification_coverage,
        experience_years_ratio=years_ratio,
        title_similarity=title_similarity,
        lexical_similarity=lexical_similarity,
        jd_keyword_recall=jd_keyword_recall,
    )

    return ComputedMatchSignals(
        features=fv,
        matching_skills=matching_skills,
        partial_skills=partial_skills,
        missing_skills=missing_skills,
        preferred_matching_skills=pref_match,
        preferred_missing_skills=pref_miss,
        skill_match_pct=round((0.75 * required_skill_coverage + 0.25 * skills_semantic_similarity) * 100.0, 1),
        experience_match_pct=round(experience_relevance * 100.0, 1),
        project_relevance_pct=round(project_relevance * 100.0, 1),
        education_match_pct=round(education_relevance * 100.0, 1),
    )


def feature_vector_to_array(fv: FeatureVector) -> np.ndarray:
    """Converts FeatureVector into ordered 1D numpy array matching FEATURE_NAMES."""
    return np.array([getattr(fv, name) for name in FEATURE_NAMES], dtype=np.float32)
