"""Automated tests for ResumeAI ML Service: parsing, NLP, ATS, embeddings, and inference."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ML_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = ML_ROOT.parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from ats_checker.checker import evaluate_ats_compatibility
from feature_engineering.features import compute_match_signals
from inference.predictor import MatchPredictor, ModelNotLoadedError
from main import app
from resume_parser.extractor import extract_docx_document, extract_pdf_document
from resume_parser.parser import parse_resume_document, parse_resume_text
from resume_parser.sanitizer import ResumeSanitizationError, sanitize_docx, sanitize_pdf
from skill_extraction.extractor import extract_job_requirements, extract_skills_from_text


def test_real_pdf_and_docx_parsing():
    pdf_path = REPO_ROOT / "resume-test.pdf"
    docx_path = REPO_ROOT / "resume-test.docx"
    assert pdf_path.exists() and docx_path.exists()

    pdf_doc = extract_pdf_document(pdf_path.read_bytes())
    pdf_parsed = parse_resume_document(pdf_doc)
    assert pdf_parsed.name == "MAX JOHNSON"
    assert pdf_parsed.email == "max.johnson@email.com"
    assert pdf_parsed.total_experience == 5.0
    assert len(pdf_parsed.experience) == 2
    assert len(pdf_parsed.education) == 2
    assert "Figma" in pdf_parsed.skills

    docx_doc = extract_docx_document(docx_path.read_bytes())
    docx_parsed = parse_resume_document(docx_doc)
    assert docx_parsed.name == "MAX JOHNSON"
    assert docx_parsed.email == "max.johnson@email.com"
    assert docx_parsed.total_experience == 5.0
    assert "Figma" in docx_parsed.skills


def test_invalid_file_sanitization():
    with pytest.raises(ResumeSanitizationError):
        sanitize_pdf(b"not a pdf at all")
    with pytest.raises(ResumeSanitizationError):
        sanitize_pdf(b"%PDF-1.4\n/JavaScript (alert(1))")
    with pytest.raises(ResumeSanitizationError):
        sanitize_docx(b"not a docx zip")


def test_skill_extraction_and_normalization():
    sample = (
        "Built web apps with React.js, ReactJS, TypeScript, NodeJS, Express.js, "
        "Postgres, Docker, K8s, and Amazon Web Services. Also worked on C++ and Go."
    )
    skills, cat = extract_skills_from_text(sample)
    assert "React" in skills
    assert skills.count("React") == 1
    assert "TypeScript" in skills
    assert "Node.js" in skills
    assert "Express.js" in skills
    assert "PostgreSQL" in skills
    assert "Docker" in skills
    assert "Kubernetes" in skills
    assert "AWS" in skills
    assert "C++" in skills
    assert "Go" in skills
    assert "React" in cat.frameworks
    assert "PostgreSQL" in cat.databases

    # Ensure common words don't trigger 'R' or 'C' false positives
    clean_skills, _ = extract_skills_from_text("Good communication and problem solving in team projects.")
    assert "C" not in clean_skills
    assert "R" not in clean_skills
    assert "Go" not in clean_skills


def test_jd_required_vs_preferred_extraction():
    jd = """
    Senior Backend Engineer
    Required Qualifications:
    - 4+ years of experience building scalable REST APIs with Python and FastAPI.
    - Strong experience with PostgreSQL, Redis, and Docker.
    - Bachelor's degree in Computer Science or equivalent.

    Preferred / Nice to have:
    - Experience with Kubernetes, Terraform, and AWS.
    """
    reqs = extract_job_requirements(jd, job_title="Senior Backend Engineer")
    assert reqs.min_years_experience == 4.0
    assert reqs.experience_level == "senior"
    assert "Python" in reqs.required_skills
    assert "FastAPI" in reqs.required_skills
    assert "PostgreSQL" in reqs.required_skills
    assert "Kubernetes" in reqs.preferred_skills
    assert "Terraform" in reqs.preferred_skills


def test_semantic_matching_rest_api_vs_express():
    resume_txt = """
    Alex Rivera
    alex@example.com | +1 555-234-5678
    Summary
    Backend engineer focused on scalable web platforms.
    Skills
    JavaScript, TypeScript, Node.js, Express.js, PostgreSQL, Docker
    Experience
    Backend Engineer | CloudScale | Jan 2021 - Present
    - Built backend services using Node.js and Express handling 20k RPS.
    - Designed relational schemas in PostgreSQL.
    Education
    Bachelor of Science in Computer Science, State University, 2020
    """
    jd = """
    Backend Software Engineer
    Requirements:
    - Experience developing RESTful APIs and backend services.
    - Proficiency with TypeScript, PostgreSQL, Docker, and Kubernetes.
    """
    parsed = parse_resume_text(resume_txt)
    reqs = extract_job_requirements(jd, job_title="Backend Software Engineer")
    signals = compute_match_signals(parsed, "Backend Software Engineer", jd, reqs)
    assert signals.features.semantic_similarity > 0.35
    assert "TypeScript" in signals.matching_skills
    assert "Kubernetes" in signals.missing_skills


def test_ats_compatibility_separate_from_job_match():
    good_resume = parse_resume_text(
        """
        Jane Doe
        jane@example.com | (555) 123-4567 | linkedin.com/in/janedoe
        Summary
        Full-stack software engineer with 4 years of experience.
        Skills
        Python, React, PostgreSQL, Docker
        Experience
        Software Engineer | Acme | Jan 2021 - Present
        - Built APIs serving 100k users with Python and PostgreSQL.
        Education
        B.S. Computer Science, Tech University, 2020
        """
    )
    ats = evaluate_ats_compatibility(good_resume)
    assert 0 <= ats.ats_score <= 100
    assert ats.ats_score >= 70

    weak_resume = parse_resume_text("Short text without sections or contact")
    weak_ats = evaluate_ats_compatibility(weak_resume)
    assert weak_ats.ats_score < ats.ats_score
    assert len(weak_ats.missing_sections) >= 2


def test_model_unavailable_raises_clean_error(tmp_path):
    missing_predictor = MatchPredictor(model_dir=tmp_path)
    assert missing_predictor.load() is False
    with pytest.raises(ModelNotLoadedError):
        missing_predictor.analyze(
            resume_text="Jane Doe\njane@example.com\nSkills\nPython",
            job_title="Python Developer",
            job_description="Looking for Python developer with 2+ years of experience building APIs.",
        )


def test_fastapi_endpoints():
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        data = health.json()
        assert data["status"] == "ok"

        # Invalid upload returns 422
        bad_upload = client.post(
            "/parse-file",
            files={"file": ("bad.pdf", b"not-a-pdf", "application/pdf")},
        )
        assert bad_upload.status_code == 422

        # Real PDF upload parses cleanly
        pdf_bytes = (REPO_ROOT / "resume-test.pdf").read_bytes()
        good_upload = client.post(
            "/parse-file",
            files={"file": ("resume-test.pdf", pdf_bytes, "application/pdf")},
        )
        assert good_upload.status_code == 200
        assert good_upload.json()["name"] == "MAX JOHNSON"

        # If model is trained & loaded, test /analyze and /match-jobs
        if data["model_loaded"]:
            analyze_resp = client.post(
                "/analyze",
                json={
                    "resume_text": (
                        "Alex Chen\nalex@example.com | +1 555-010-2030\n"
                        "Summary\nML Engineer with 4 years building Python and PyTorch pipelines.\n"
                        "Skills\nPython, PyTorch, Scikit-learn, XGBoost, FastAPI, Docker, PostgreSQL, AWS\n"
                        "Experience\nMachine Learning Engineer | DataCorp | Jan 2021 - Present\n"
                        "- Trained XGBoost and neural ranking models improving conversion by 18%.\n"
                        "Projects\nResume Matcher | Python, FastAPI, Sentence Transformers\n"
                        "- Built semantic matching pipeline.\n"
                        "Education\nM.S. in Computer Science, 2020\n"
                    ),
                    "job_title": "Machine Learning Engineer",
                    "job_description": (
                        "Requirements:\n- 3+ years experience in Python, Scikit-learn, XGBoost, PyTorch.\n"
                        "- Experience deploying FastAPI microservices with Docker and AWS.\n"
                        "Preferred:\n- Kubernetes, MLflow.\n"
                    ),
                },
            )
            assert analyze_resp.status_code == 200
            body = analyze_resp.json()
            assert 0 <= body["overall_job_match"] <= 100
            assert 0 <= body["ats_compatibility"] <= 100
            assert "Python" in body["matching_skills"]
            assert "Kubernetes" in body["preferred_missing_skills"]
            assert len(body["feature_contributions"]) == 12

            # Test automatic /recommend-profile for entry-level ML candidate with projects
            rec_resp = client.post(
                "/recommend-profile",
                json={
                    "resume_text": (
                        "Priya Sharma\npriya.sharma@email.com | +91 9876543210\n"
                        "Summary\nComputer Science undergraduate focused on Machine Learning, Python, and NLP.\n"
                        "Skills\nPython, Scikit-learn, TensorFlow, Pandas, NumPy, SQL, Git\n"
                        "Experience\nMachine Learning Intern | AI Labs | Jun 2025 - Aug 2025\n"
                        "- Built text classification pipeline using Scikit-learn and TensorFlow.\n"
                        "Projects\nSmart Resume Analyzer | Python, Scikit-learn, Pandas\n"
                        "- Trained supervised classifiers and evaluated ROC-AUC across held-out data.\n"
                        "Education\nB.Tech in Computer Science, 2026\n"
                    )
                },
            )
            assert rec_resp.status_code == 200
            rec = rec_resp.json()
            assert rec["candidate_profile"]["name"] == "Priya Sharma"
            assert rec["candidate_profile"]["internship_count"] == 1
            assert "Internship" in rec["candidate_profile"]["detected_experience_level"] or "Entry" in rec["candidate_profile"]["detected_experience_level"]
            assert "Priya" not in " ".join(rec["candidate_profile"]["search_queries"])
            role_titles = [r["role_title"] for r in rec["recommended_roles"]]
            assert len(role_titles) >= 2
            assert any("Machine Learning" in t or "Data" in t or "Python" in t for t in role_titles)
            assert not any("UX / Product Design" in t for t in role_titles)
            assert 0 <= rec["resume_analysis"]["overall_job_match"] <= 100
            assert 0 <= rec["resume_analysis"]["ats_compatibility"] <= 100

