"""Automatic candidate profiling, domain detection, and ML-backed role recommendation."""

from __future__ import annotations

import re
from collections import Counter
from typing import Literal

from embeddings.encoder import (
    build_job_section_texts,
    build_resume_section_texts,
    cosine_similarity,
    encode_texts,
)
from feature_engineering.features import ComputedMatchSignals, compute_match_signals, feature_vector_to_array
from inference.predictor import predictor
from resume_parser.parser import parse_resume_text
from schemas import (
    AnalysisResponse,
    CandidateProfileSummary,
    CareerDomainMatch,
    LayoutMetadata,
    ParsedResume,
    ProfileRecommendationResponse,
    RoleRecommendation,
)
from skill_extraction.extractor import extract_job_requirements

MatchTier = Literal["Strong Match", "Potential Match", "Weak Match"]

_INTERNSHIP_RE = re.compile(r"\b(?:intern|internship|trainee|apprentice|co-?op|fellow)\b", re.IGNORECASE)
_SENIOR_TITLE_RE = re.compile(r"\b(?:senior|sr\.?|staff|principal|lead|architect|manager|director)\b", re.IGNORECASE)

# Canonical role catalog mapped across seniority levels and domains.
# Each entry uses real technical descriptions parsed through extract_job_requirements()
# and scored via the trained ML compatibility model + Sentence Transformers.
_ROLE_CATALOG: list[dict] = [
    {
        "domain": "Machine Learning & AI",
        "titles": {
            "entry": "Machine Learning Intern",
            "junior": "Junior Machine Learning Engineer",
            "mid": "Machine Learning Engineer",
            "senior": "Senior Machine Learning Engineer",
        },
        "search_terms": ["machine learning", "python"],
        "required": ["Python", "Machine Learning", "Scikit-learn"],
        "preferred": ["PyTorch", "TensorFlow", "XGBoost", "NumPy", "Pandas", "Docker", "SQL"],
        "description": (
            "Develop, train, and evaluate supervised and unsupervised machine learning models using Python, "
            "Scikit-learn, PyTorch, or TensorFlow. Perform feature engineering, data preprocessing with Pandas "
            "and NumPy, model evaluation, and deploy inference pipelines."
        ),
    },
    {
        "domain": "Data Science & Analytics",
        "titles": {
            "entry": "Data Science Intern",
            "junior": "Junior Data Scientist",
            "mid": "Data Scientist",
            "senior": "Senior Data Scientist",
        },
        "search_terms": ["data science", "python"],
        "required": ["Python", "SQL", "Data Science"],
        "preferred": ["Pandas", "NumPy", "Scikit-learn", "Machine Learning", "Tableau", "Power BI"],
        "description": (
            "Analyze complex datasets, build statistical and predictive models, run hypothesis tests and "
            "A/B experiments using Python, SQL, Pandas, NumPy, and Scikit-learn, and communicate findings."
        ),
    },
    {
        "domain": "Data Science & Analytics",
        "titles": {
            "entry": "Data Analyst Intern",
            "junior": "Junior Data Analyst",
            "mid": "Data Analyst",
            "senior": "Senior Data Analyst",
        },
        "search_terms": ["data analyst", "sql"],
        "required": ["SQL", "Excel", "Pandas"],
        "preferred": ["Python", "Tableau", "Power BI", "Looker", "Data Science"],
        "description": (
            "Query relational databases with SQL, clean and analyze operational datasets in Python/Pandas or "
            "Excel, and build business intelligence dashboards in Tableau, Power BI, or Looker."
        ),
    },
    {
        "domain": "Machine Learning & AI",
        "titles": {
            "entry": "AI / NLP Engineering Intern",
            "junior": "Junior AI / NLP Engineer",
            "mid": "AI / NLP Engineer",
            "senior": "Senior AI / NLP Engineer",
        },
        "search_terms": ["ai engineer", "nlp"],
        "required": ["Python", "Natural Language Processing"],
        "preferred": ["Hugging Face Transformers", "PyTorch", "spaCy", "Generative AI", "LangChain", "FastAPI"],
        "description": (
            "Build natural language processing, semantic search, embeddings, retrieval-augmented generation, "
            "and transformer-based ML pipelines with Python, spaCy, PyTorch, and Hugging Face Transformers."
        ),
    },
    {
        "domain": "Frontend Engineering",
        "titles": {
            "entry": "Frontend Developer Intern",
            "junior": "Junior Frontend Developer",
            "mid": "Frontend Developer",
            "senior": "Senior Frontend Engineer",
        },
        "search_terms": ["frontend developer", "react"],
        "required": ["JavaScript", "React", "HTML", "CSS"],
        "preferred": ["TypeScript", "Next.js", "Tailwind CSS", "Redux", "Frontend Development", "Git"],
        "description": (
            "Build responsive, accessible web user interfaces using React, Next.js, TypeScript, JavaScript, "
            "HTML, CSS, and Tailwind CSS. Integrate REST or GraphQL APIs and manage application state."
        ),
    },
    {
        "domain": "Backend Engineering",
        "titles": {
            "entry": "Backend Developer Intern",
            "junior": "Junior Backend Developer",
            "mid": "Backend Developer",
            "senior": "Senior Backend Engineer",
        },
        "search_terms": ["backend developer", "api"],
        "required": ["REST APIs", "SQL", "Backend Development"],
        "preferred": ["Python", "Node.js", "FastAPI", "Express.js", "PostgreSQL", "Docker", "Redis", "Java"],
        "description": (
            "Design and implement scalable backend services, RESTful APIs, authentication, and database schemas "
            "with Python/FastAPI, Node.js/Express, Java/Spring Boot, PostgreSQL, Redis, and Docker."
        ),
    },
    {
        "domain": "Full-Stack Development",
        "titles": {
            "entry": "Full-Stack Developer Intern",
            "junior": "Junior Full-Stack Developer",
            "mid": "Full-Stack Developer",
            "senior": "Senior Full-Stack Engineer",
        },
        "search_terms": ["full stack developer", "react"],
        "required": ["JavaScript", "React", "Node.js"],
        "preferred": ["TypeScript", "Next.js", "PostgreSQL", "MongoDB", "REST APIs", "Docker", "Python"],
        "description": (
            "Develop end-to-end web applications across frontend React/Next.js interfaces and backend "
            "Node.js, Python, or Express APIs backed by PostgreSQL or MongoDB databases."
        ),
    },
    {
        "domain": "Software Engineering",
        "titles": {
            "entry": "Software Engineering Intern",
            "junior": "Junior Software Engineer",
            "mid": "Software Engineer",
            "senior": "Senior Software Engineer",
        },
        "search_terms": ["software engineer", "developer"],
        "required": ["Git", "Unit Testing", "REST APIs"],
        "preferred": ["Python", "Java", "TypeScript", "C++", "SQL", "System Design", "Docker", "Agile"],
        "description": (
            "Write clean, tested, maintainable production software in Python, Java, TypeScript, Go, or C++, "
            "collaborate via Git and agile workflows, build APIs, and troubleshoot system issues."
        ),
    },
    {
        "domain": "Backend Engineering",
        "titles": {
            "entry": "Python Developer Intern",
            "junior": "Junior Python Developer",
            "mid": "Python Developer",
            "senior": "Senior Python Engineer",
        },
        "search_terms": ["python developer", "fastapi"],
        "required": ["Python", "SQL"],
        "preferred": ["FastAPI", "Django", "Flask", "PostgreSQL", "Docker", "REST APIs", "Pytest"],
        "description": (
            "Build Python applications, automation scripts, and web APIs with FastAPI, Django, or Flask, "
            "connecting to PostgreSQL/MySQL databases with automated pytest coverage."
        ),
    },
    {
        "domain": "Data Engineering",
        "titles": {
            "entry": "Data Engineering Intern",
            "junior": "Junior Data Engineer",
            "mid": "Data Engineer",
            "senior": "Senior Data Engineer",
        },
        "search_terms": ["data engineer", "etl"],
        "required": ["Python", "SQL", "Data Engineering"],
        "preferred": ["Apache Spark", "Airflow", "dbt", "Snowflake", "BigQuery", "AWS", "Docker"],
        "description": (
            "Design reliable ETL/ELT data pipelines, data warehouses, and batch/streaming ingestion workflows "
            "using Python, SQL, Apache Spark, Airflow, dbt, and cloud storage."
        ),
    },
    {
        "domain": "Cloud & DevOps Engineering",
        "titles": {
            "entry": "DevOps / Cloud Intern",
            "junior": "Junior DevOps Engineer",
            "mid": "DevOps / Cloud Engineer",
            "senior": "Senior DevOps / SRE Engineer",
        },
        "search_terms": ["devops engineer", "kubernetes"],
        "required": ["Docker", "Linux", "CI/CD"],
        "preferred": ["Kubernetes", "AWS", "Google Cloud", "Microsoft Azure", "Terraform", "Bash", "Git"],
        "description": (
            "Automate CI/CD deployment pipelines, containerize workloads with Docker and Kubernetes, manage "
            "cloud infrastructure on AWS, GCP, or Azure using Terraform, and monitor Linux servers."
        ),
    },
    {
        "domain": "Mobile Development",
        "titles": {
            "entry": "Mobile Developer Intern",
            "junior": "Junior Mobile Developer",
            "mid": "Mobile App Developer",
            "senior": "Senior Mobile Engineer",
        },
        "search_terms": ["mobile developer", "react native"],
        "required": ["Git", "REST APIs"],
        "preferred": ["React Native", "Flutter", "Swift", "Kotlin", "Dart", "TypeScript", "Firebase"],
        "description": (
            "Develop cross-platform or native iOS and Android mobile applications using React Native, "
            "Flutter/Dart, Swift, or Kotlin integrated with REST APIs and Firebase."
        ),
    },
    {
        "domain": "Product & UX Design",
        "titles": {
            "entry": "UX / Product Design Intern",
            "junior": "Junior UX / UI Designer",
            "mid": "UX / UI Designer",
            "senior": "Senior Product Designer",
        },
        "search_terms": ["ux designer", "figma"],
        "required": ["Figma", "UX/UI Design"],
        "preferred": ["Adobe XD", "Sketch", "InVision", "HTML", "CSS", "Product Management"],
        "description": (
            "Conduct user research, build wireframes, interactive prototypes, and scalable design systems in "
            "Figma, collaborate closely with engineering teams, and run usability testing."
        ),
    },
    {
        "domain": "QA & Test Engineering",
        "titles": {
            "entry": "QA Automation Intern",
            "junior": "Junior QA Automation Engineer",
            "mid": "QA Automation Engineer",
            "senior": "Senior SDET / QA Lead",
        },
        "search_terms": ["qa engineer", "automation testing"],
        "required": ["Unit Testing", "Git"],
        "preferred": ["Playwright", "Cypress", "Selenium", "Pytest", "Jest", "CI/CD", "Python", "JavaScript"],
        "description": (
            "Build automated end-to-end, API, and regression test suites using Playwright, Cypress, Selenium, "
            "Pytest, or Jest integrated with CI/CD pipelines."
        ),
    },
]


def _detect_internships(parsed: ParsedResume) -> int:
    count = 0
    for exp in parsed.experience:
        if _INTERNSHIP_RE.search(exp.title) or _INTERNSHIP_RE.search(exp.company):
            count += 1
    return count


def _detect_experience_tier(parsed: ParsedResume) -> tuple[str, str]:
    """
    Returns (human_readable_label, catalog_bucket in {'entry','junior','mid','senior'}).
    Accounts for entry-level candidates with projects and internships so they are matched accurately.
    """
    years = parsed.total_experience
    internships = _detect_internships(parsed)
    has_senior_title = any(_SENIOR_TITLE_RE.search(e.title) for e in parsed.experience)

    if years >= 6.0 or (years >= 4.5 and has_senior_title):
        return f"Senior ({years:.1f} yrs)", "senior"
    if years >= 3.0:
        return f"Mid-Level ({years:.1f} yrs)", "mid"
    if years >= 1.0:
        return f"Junior ({years:.1f} yrs)", "junior"
    if internships > 0 or parsed.experience:
        return "Internship / Fresher", "entry"
    return "Entry Level / Student", "entry"


def _rank_strongest_skills(parsed: ParsedResume) -> list[str]:
    """Ranks extracted canonical skills by concrete evidence across experience, projects, and skills list."""
    scores: Counter[str] = Counter()
    for s in parsed.skills:
        scores[s] += 1

    # Evidence weighting: work experience and projects carry extra weight
    exp_text = " ".join(
        f"{e.title} {' '.join(e.bullets)}" for e in parsed.experience
    ).lower()
    proj_text = " ".join(
        f"{p.name} {p.description} {' '.join(p.technologies)} {' '.join(p.bullets)}"
        for p in parsed.projects
    ).lower()

    for s in parsed.skills:
        low = s.lower()
        if low in exp_text:
            scores[s] += 3
        if low in proj_text or any(s == t for p in parsed.projects for t in p.technologies):
            scores[s] += 2

    ordered = [s for s, _ in scores.most_common()]
    # Prefer hard technical skills ahead of generic soft skills in top list
    soft = set(parsed.categorized_skills.soft_skills)
    tech_first = [s for s in ordered if s not in soft] + [s for s in ordered if s in soft]
    return tech_first[:12]


def classify_match_tier(
    *,
    overall_score: float,
    required_skill_coverage: float,
    matching_skills: list[str],
    missing_skills: list[str],
    min_years_required: float | None,
    candidate_years: float,
    project_relevance: float = 0.0,
    semantic_similarity: float = 0.0,
) -> MatchTier:
    """
    Transparently classifies fit into Strong Match / Potential Match / Weak Match.
    Prevents claiming Strong Match when mandatory core requirements are clearly missing.
    Also accounts for entry-level candidates with relevant projects.
    """
    severe_skill_gap = (
        len(missing_skills) > len(matching_skills)
        and required_skill_coverage < 0.35
    )
    large_exp_gap = bool(
        min_years_required
        and min_years_required >= 4.0
        and (candidate_years + 2.5) < min_years_required
    )

    if severe_skill_gap or large_exp_gap:
        if (
            not large_exp_gap
            and required_skill_coverage >= 0.25
            and (project_relevance >= 0.50 or semantic_similarity >= 0.45)
        ):
            return "Potential Match"
        return "Weak Match"

    if overall_score >= 66.0 and required_skill_coverage >= 0.45:
        return "Strong Match"
    if (
        overall_score >= 42.0
        or (required_skill_coverage >= 0.30 and (project_relevance >= 0.45 or semantic_similarity >= 0.42))
    ):
        return "Potential Match"
    return "Weak Match"


def _build_role_description(role: dict, title: str, bucket: str) -> str:
    req_str = ", ".join(role["required"])
    pref_str = ", ".join(role["preferred"])
    yr_line = {
        "entry": "0-1 years of experience or relevant academic/personal projects.",
        "junior": "1-2 years of software or project experience.",
        "mid": "3+ years of professional experience.",
        "senior": "5+ years of professional experience.",
    }.get(bucket, "")
    return (
        f"{title}\n"
        f"Required Qualifications: Strong foundation in {req_str}. {yr_line}\n"
        f"Preferred / Nice to have: Experience with {pref_str}.\n"
        f"Role Overview: {role['description']}"
    )


def recommend_profile_and_roles(
    *,
    parsed_resume: ParsedResume | None = None,
    resume_text: str | None = None,
    layout_metadata: LayoutMetadata | None = None,
) -> ProfileRecommendationResponse:
    """
    Parses resume (if needed), builds a full candidate profile, evaluates domain & role fit
    using the trained ML pipeline + Sentence Transformers, and runs an automatic ATS & resume audit.
    """
    predictor.ensure_loaded()

    if parsed_resume is None:
        if not resume_text or not resume_text.strip():
            raise ValueError("Either parsed_resume or resume_text must be provided.")
        parsed = parse_resume_text(resume_text, layout=layout_metadata)
    else:
        parsed = parsed_resume

    exp_label, exp_bucket = _detect_experience_tier(parsed)
    internship_count = _detect_internships(parsed)
    strongest_skills = _rank_strongest_skills(parsed)

    # Pre-encode resume sections once for fast batch evaluation across catalog roles
    r_texts = build_resume_section_texts(parsed)
    r_keys = [(k, v) for k, v in r_texts.items() if v]
    r_encoded = encode_texts([v for _, v in r_keys])
    r_vecs = {k: r_encoded[idx] for idx, (k, _) in enumerate(r_keys)}

    # Prepare role texts and batch-encode them once
    prepared_roles: list[tuple[dict, str, str, object]] = []
    j_keys: list[tuple[int, str, str]] = []
    j_texts_flat: list[str] = []

    for idx, role in enumerate(_ROLE_CATALOG):
        title = role["titles"].get(exp_bucket, role["titles"]["mid"])
        jd = _build_role_description(role, title, exp_bucket)
        reqs = extract_job_requirements(jd, job_title=title)
        # Ensure clean exact separation of required vs preferred from role spec
        reqs = reqs.model_copy(
            update={
                "required_skills": list(role["required"]),
                "preferred_skills": list(role["preferred"]),
                "all_skills": list(dict.fromkeys(role["required"] + role["preferred"])),
            }
        )
        prepared_roles.append((role, title, jd, reqs))
        sec_map = build_job_section_texts(title, jd, reqs)
        for sec, txt in sec_map.items():
            if txt:
                j_keys.append((idx, sec, txt))
                j_texts_flat.append(txt)

    j_encoded = encode_texts(j_texts_flat)
    j_vecs_map: dict[int, dict] = {idx: {} for idx in range(len(prepared_roles))}
    for flat_idx, (role_idx, sec, _) in enumerate(j_keys):
        j_vecs_map[role_idx][sec] = j_encoded[flat_idx]

    scored_roles: list[tuple[dict, str, str, object, ComputedMatchSignals, float, MatchTier]] = []
    domain_scores: dict[str, list[tuple[float, list[str]]]] = {}

    for idx, (role, title, jd, reqs) in enumerate(prepared_roles):
        signals = compute_match_signals(
            parsed,
            title,
            jd,
            reqs,
            precomputed_resume_vecs=r_vecs,
            precomputed_job_vecs=j_vecs_map[idx],
        )
        arr = feature_vector_to_array(signals.features)
        ml_score = predictor.predict_score(arr)
        tier = classify_match_tier(
            overall_score=ml_score,
            required_skill_coverage=signals.features.required_skill_coverage,
            matching_skills=signals.matching_skills,
            missing_skills=signals.missing_skills,
            min_years_required=reqs.min_years_experience,
            candidate_years=parsed.total_experience,
            project_relevance=signals.features.project_relevance,
            semantic_similarity=signals.features.semantic_similarity,
        )
        scored_roles.append((role, title, jd, reqs, signals, ml_score, tier))

        all_matched = list(dict.fromkeys(signals.matching_skills + signals.preferred_matching_skills))
        domain_scores.setdefault(role["domain"], []).append((ml_score, all_matched))

    # Sort roles by genuine skill coverage + ML score so irrelevant roles never outrank real fit
    scored_roles.sort(
        key=lambda item: (
            item[4].features.required_skill_coverage * 35.0
            + item[5] * 0.65
            + len(item[4].preferred_matching_skills) * 2.0
        ),
        reverse=True,
    )

    # Filter role recommendations intelligently: don't recommend unrelated roles to every candidate
    recommended_roles: list[RoleRecommendation] = []
    search_queries_pool: list[str] = []

    for role, title, jd, reqs, signals, ml_score, tier in scored_roles:
        matched_total = list(dict.fromkeys(signals.matching_skills + signals.preferred_matching_skills))
        if len(recommended_roles) >= 5:
            break
        # Keep genuine fits (or top 2 honest fallbacks if resume has very sparse text)
        is_relevant = (
            (len(signals.matching_skills) >= 1 and ml_score >= 34.0)
            or (len(matched_total) >= 2 and ml_score >= 32.0)
            or len(recommended_roles) < 2
        )
        if not is_relevant:
            continue

        reasons: list[str] = []
        if matched_total:
            reasons.append(f"Demonstrated skills in {', '.join(matched_total[:5])}")
        if parsed.projects and signals.project_relevance_pct >= 45:
            reasons.append(f"{len(parsed.projects)} applied project(s) reinforce practical readiness")
        if parsed.education:
            top_edu = parsed.education[0]
            deg = " ".join(p for p in [top_edu.degree, top_edu.field] if p).strip()
            if deg:
                reasons.append(f"academic background in {deg}")
        if not reasons:
            reasons.append("Partial semantic alignment from resume experience and coursework")

        missing_quals = list(signals.missing_skills)
        if not missing_quals and signals.preferred_missing_skills:
            missing_quals = [f"{s} (preferred)" for s in signals.preferred_missing_skills[:3]]

        recommended_roles.append(
            RoleRecommendation(
                role_title=title,
                domain=role["domain"],
                match_score=ml_score,
                match_tier=tier,
                why_qualified=". ".join(reasons) + ".",
                matching_skills=matched_total,
                missing_qualifications=missing_quals,
            )
        )
        for q in role["search_terms"]:
            if q not in search_queries_pool:
                search_queries_pool.append(q)

    # Add top non-soft technical skills to job search queries (never candidate name!)
    soft_set = set(parsed.categorized_skills.soft_skills)
    for sk in strongest_skills:
        if sk not in soft_set and sk.lower() not in [q.lower() for q in search_queries_pool]:
            search_queries_pool.append(sk.lower())
        if len(search_queries_pool) >= 6:
            break

    # Top career domains sorted by best role score in that domain
    career_domains: list[CareerDomainMatch] = []
    for dom, items in domain_scores.items():
        best_score = max(s for s, _ in items)
        dom_skills = sorted({sk for _, mlist in items for sk in mlist})
        career_domains.append(
            CareerDomainMatch(
                domain=dom,
                fit_score=round(best_score, 1),
                matching_skills=dom_skills[:8],
            )
        )
    career_domains.sort(key=lambda d: d.fit_score, reverse=True)
    relevant_domains = [d for d in career_domains if d.fit_score >= 38.0][:3] or career_domains[:2]

    degree_spec = ""
    if parsed.education:
        ed = parsed.education[0]
        parts = [p for p in [ed.degree, ed.field] if p]
        degree_spec = " in ".join(parts) if len(parts) == 2 and parts[0].lower() not in parts[1].lower() else " ".join(parts)
        if ed.institution and degree_spec:
            degree_spec = f"{degree_spec} — {ed.institution}"
        elif ed.institution:
            degree_spec = ed.institution

    top_role_names = [r.role_title for r in recommended_roles[:3]]
    top_dom_names = [d.domain for d in relevant_domains[:2]]
    cap_parts = []
    if parsed.name or parsed.full_name:
        cap_parts.append(f"{parsed.name or parsed.full_name} is profiled at {exp_label} level")
    else:
        cap_parts.append(f"Profiled at {exp_label} level")
    if top_dom_names:
        cap_parts.append(f"primarily aligned with {' & '.join(top_dom_names)}")
    if strongest_skills:
        cap_parts.append(f"anchored by {', '.join(strongest_skills[:5])}")
    capability_summary = ", ".join(cap_parts) + (
        f". Best-fitting target roles include {', '.join(top_role_names)}." if top_role_names else "."
    )

    candidate_profile = CandidateProfileSummary(
        name=parsed.name or parsed.full_name or "Candidate",
        email=parsed.email,
        phone=parsed.phone,
        linkedin=parsed.linkedin,
        github=parsed.github,
        summary=parsed.summary,
        degree_specialization=degree_spec,
        detected_experience_level=exp_label,
        total_experience_years=parsed.total_experience,
        internship_count=internship_count,
        project_count=len(parsed.projects),
        strongest_skills=strongest_skills,
        career_domains=relevant_domains,
        search_queries=search_queries_pool[:5],
        capability_summary=capability_summary,
    )

    # Full ML + ATS benchmark analysis against the candidate's #1 fitted role
    best_role, best_title, best_jd, _best_reqs, *_ = scored_roles[0]
    resume_analysis: AnalysisResponse = predictor.analyze(
        parsed_resume=parsed,
        job_title=f"{best_title} (Auto-Profile Benchmark)",
        job_description=best_jd,
    )

    return ProfileRecommendationResponse(
        candidate_profile=candidate_profile,
        recommended_roles=recommended_roles,
        resume_analysis=resume_analysis,
        parsed_resume=parsed,
    )
