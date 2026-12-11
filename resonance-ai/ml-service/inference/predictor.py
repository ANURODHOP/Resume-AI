"""Inference engine loading the trained supervised ML model artifact."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from ats_checker.checker import evaluate_ats_compatibility
from config import settings
from feature_engineering.features import (
    FEATURE_LABELS,
    FEATURE_NAMES,
    ComputedMatchSignals,
    compute_match_signals,
    feature_vector_to_array,
)
from resume_parser.parser import parse_resume_text
from schemas import (
    AnalysisResponse,
    FeatureContribution,
    LayoutMetadata,
    ParsedResume,
)
from skill_extraction.extractor import extract_job_requirements

logger = logging.getLogger(__name__)


class ModelNotLoadedError(RuntimeError):
    """Raised when the trained ML model artifact cannot be loaded."""


class MatchPredictor:
    def __init__(self, model_dir: Path | None = None) -> None:
        self.model_dir = model_dir or settings.model_dir
        self.model: Any = None
        self.metadata: dict[str, Any] = {}
        self.loaded: bool = False

    def load(self) -> bool:
        model_path = self.model_dir / "best_model.joblib"
        meta_path = self.model_dir / "model_metadata.json"
        if not model_path.exists() or not meta_path.exists():
            logger.warning("Trained ML model artifact not found at %s", model_path)
            self.loaded = False
            return False

        self.model = joblib.load(model_path)
        self.metadata = json.loads(meta_path.read_text(encoding="utf-8"))
        self.loaded = True
        logger.info(
            "Loaded trained ML model: name=%s version=%s",
            self.metadata.get("best_model_name"),
            self.metadata.get("model_version"),
        )
        return True

    def ensure_loaded(self) -> None:
        if not self.loaded:
            if not self.load():
                raise ModelNotLoadedError(
                    "Trained ML scoring model is not loaded. Run training/train.py to produce models/best_model.joblib."
                )

    def predict_score(self, feature_arr: np.ndarray) -> float:
        """Runs the saved ML model to return a calibrated compatibility score in [0, 100]."""
        self.ensure_loaded()
        X = feature_arr.reshape(1, -1)
        task_type = self.metadata.get("task_type", "regression")

        if task_type == "multiclass_expected_score" and hasattr(self.model, "predict_proba"):
            probs = self.model.predict_proba(X)[0]
            classes = list(getattr(self.model, "classes_", [0, 1, 2]))
            # Map ordinal classes {0: No Fit (0), 1: Potential Fit (50), 2: Good Fit (100)}
            score_map = {0: 0.0, 1: 50.0, 2: 100.0}
            score = sum(float(p) * score_map.get(int(c), 50.0) for p, c in zip(probs, classes))
            return round(float(np.clip(score, 0.0, 100.0)), 1)

        if hasattr(self.model, "predict_proba"):
            prob = float(self.model.predict_proba(X)[0][1])
            return round(float(np.clip(prob * 100.0, 0.0, 100.0)), 1)

        pred = float(self.model.predict(X)[0])
        # If regressor was trained on 0..1 target, scale to 0..100
        if self.metadata.get("target_scale", "0_100") == "0_1":
            pred *= 100.0
        return round(float(np.clip(pred, 0.0, 100.0)), 1)

    def explain_features(self, signals: ComputedMatchSignals) -> list[FeatureContribution]:
        """Computes transparent per-feature contributions using learned importances & baseline means."""
        self.ensure_loaded()
        importances: dict[str, float] = self.metadata.get("feature_importances", {})
        means: dict[str, float] = self.metadata.get("feature_means", {})

        contributions: list[FeatureContribution] = []
        for name in FEATURE_NAMES:
            val = float(getattr(signals.features, name))
            imp = float(importances.get(name, 1.0 / len(FEATURE_NAMES)))
            mean = float(means.get(name, 0.5))
            # Signed contribution relative to training baseline, scaled for readability
            impact = round((val - mean) * imp * 100.0, 2)
            if impact >= 0.8 or val >= 0.72:
                direction = "positive"
            elif impact <= -0.8 or val < 0.38:
                direction = "negative"
            else:
                direction = "neutral"

            contributions.append(
                FeatureContribution(
                    feature=name,
                    label=FEATURE_LABELS.get(name, name),
                    value=round(val, 4),
                    impact=impact,
                    direction=direction,
                    explanation=_feature_explanation(name, val, signals),
                )
            )

        contributions.sort(key=lambda c: abs(c.impact), reverse=True)
        return contributions

    def analyze(
        self,
        *,
        parsed_resume: ParsedResume | None = None,
        resume_text: str | None = None,
        layout_metadata: LayoutMetadata | None = None,
        job_title: str = "Target Role",
        job_description: str,
    ) -> AnalysisResponse:
        self.ensure_loaded()

        if parsed_resume is None:
            if not resume_text or not resume_text.strip():
                raise ValueError("Either parsed_resume or resume_text must be provided.")
            parsed = parse_resume_text(resume_text, layout=layout_metadata)
        else:
            parsed = parsed_resume

        job_reqs = extract_job_requirements(job_description, job_title=job_title)
        signals = compute_match_signals(parsed, job_title, job_description, job_reqs)
        arr = feature_vector_to_array(signals.features)
        overall_score = self.predict_score(arr)
        ats_report = evaluate_ats_compatibility(parsed, job_reqs)
        contributions = self.explain_features(signals)
        recommendations = _generate_recommendations(parsed, job_reqs, signals, ats_report)

        return AnalysisResponse(
            overall_job_match=overall_score,
            ats_compatibility=ats_report.ats_score,
            skill_match=signals.skill_match_pct,
            experience_match=signals.experience_match_pct,
            project_relevance=signals.project_relevance_pct,
            education_match=signals.education_match_pct,
            semantic_similarity=signals.features.semantic_similarity,
            matching_skills=signals.matching_skills,
            partial_skills=signals.partial_skills,
            missing_skills=signals.missing_skills,
            preferred_matching_skills=signals.preferred_matching_skills,
            preferred_missing_skills=signals.preferred_missing_skills,
            recommendations=recommendations,
            feature_vector=signals.features,
            feature_contributions=contributions,
            ats_report=ats_report,
            parsed_resume=parsed,
            job_requirements=job_reqs,
            model_info={
                "model_name": self.metadata.get("best_model_name"),
                "model_version": self.metadata.get("model_version"),
                "dataset_version": self.metadata.get("dataset_version"),
                "validation_status": self.metadata.get("validation_status"),
                "test_metrics": self.metadata.get("test_metrics", {}),
            },
        )


def _feature_explanation(name: str, val: float, signals: ComputedMatchSignals) -> str:
    pct = round(val * 100)
    if name == "required_skill_coverage":
        return (
            f"Matched {len(signals.matching_skills)} required skills directly"
            + (f" and {len(signals.partial_skills)} adjacent skills" if signals.partial_skills else "")
            + f" ({pct}% coverage)."
        )
    if name == "preferred_skill_coverage":
        return f"Preferred/bonus skill coverage is {pct}%."
    if name == "semantic_similarity":
        return f"Document-level semantic alignment via Sentence Transformers is {pct}%."
    if name == "skills_semantic_similarity":
        return f"Technical skill-stack embedding similarity is {pct}%."
    if name == "experience_relevance":
        return f"Work experience content & tenure relevance scored {pct}%."
    if name == "education_relevance":
        return f"Academic background and degree-level alignment scored {pct}%."
    if name == "project_relevance":
        return f"Projects and applied build evidence scored {pct}% against the role."
    if name == "qualification_coverage":
        return f"Combined required skill, degree, and credential coverage is {pct}%."
    if name == "experience_years_ratio":
        return f"Experience duration compatibility ratio is {pct}%."
    if name == "title_similarity":
        return f"Role title semantic similarity is {pct}%."
    if name == "lexical_similarity":
        return f"Domain terminology cosine overlap between resume and job text is {pct}%."
    if name == "jd_keyword_recall":
        return f"Resume covers {pct}% of distinct domain terms from the job description."
    return f"Feature score: {pct}%."


def _generate_recommendations(
    parsed: ParsedResume,
    job_reqs,
    signals: ComputedMatchSignals,
    ats_report,
) -> list[str]:
    recs: list[str] = []

    if signals.missing_skills:
        top_missing = ", ".join(signals.missing_skills[:5])
        recs.append(
            f"Address key missing required skills ({top_missing}) by highlighting relevant projects or upskilling before applying."
        )
    if signals.partial_skills:
        recs.append(
            f"You have adjacent experience near {', '.join(signals.partial_skills[:4])}; clarify transferable concepts or list exact tooling where applicable."
        )
    if signals.preferred_missing_skills:
        recs.append(
            f"Consider emphasizing any familiarity with preferred qualifications: {', '.join(signals.preferred_missing_skills[:4])}."
        )
    if not parsed.projects:
        recs.append(
            "Add a dedicated Projects section detailing technical architecture, tools used, and measurable outcomes."
        )
    elif signals.project_relevance_pct < 55:
        recs.append(
            "Tailor project descriptions to surface technologies and problems aligned with the target job description."
        )
    if job_reqs.min_years_experience and parsed.total_experience < job_reqs.min_years_experience:
        recs.append(
            f"The role specifies ~{int(job_reqs.min_years_experience)}+ years of experience (parsed: {parsed.total_experience} yrs); emphasize high-ownership impact and project depth."
        )
    if parsed.experience and not any(
        any(ch.isdigit() for ch in b) for e in parsed.experience for b in e.bullets
    ):
        recs.append(
            "Add measurable metrics (latency, conversion, revenue, scale) to your experience bullets."
        )
    if ats_report.ats_score < 80 and ats_report.suggestions:
        recs.append(f"ATS readability tip: {ats_report.suggestions[0]}")

    if not recs:
        recs.append("Strong alignment across skills, experience, and ATS formatting. Tailor your summary to mirror the role's top priorities.")

    return recs[:6]


predictor = MatchPredictor()
