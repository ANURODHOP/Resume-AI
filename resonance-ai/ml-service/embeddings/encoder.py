"""Semantic embedding engine powered by Sentence Transformers (all-MiniLM-L6-v2)."""

from __future__ import annotations

import logging
from functools import lru_cache

import numpy as np
from sentence_transformers import SentenceTransformer

from config import settings
from schemas import JobRequirements, ParsedResume

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def get_embedding_model() -> SentenceTransformer:
    logger.info("Loading SentenceTransformer model: %s", settings.embedding_model_name)
    return SentenceTransformer(settings.embedding_model_name)


def encode_texts(texts: list[str]) -> np.ndarray:
    """Returns L2-normalized embeddings of shape (N, D)."""
    if not texts:
        return np.zeros((0, 384), dtype=np.float32)
    safe_texts = [t.strip() if t and t.strip() else "empty" for t in texts]
    model = get_embedding_model()
    vecs = model.encode(
        safe_texts,
        batch_size=32,
        normalize_embeddings=True,
        show_progress_bar=False,
    )
    return np.asarray(vecs, dtype=np.float32)


def encode_text(text: str) -> np.ndarray:
    return encode_texts([text])[0]


def cosine_similarity(vec_a: np.ndarray, vec_b: np.ndarray) -> float:
    """Computes cosine similarity clamped to [0.0, 1.0] for normalized vectors."""
    if vec_a.size == 0 or vec_b.size == 0:
        return 0.0
    sim = float(np.dot(vec_a, vec_b))
    return max(0.0, min(1.0, sim))


def embed_for_pgvector(text: str, target_dim: int = 768) -> list[float]:
    """
    Produces a normalized embedding vector compatible with pgvector columns
    (e.g. existing vector(768) schema in Supabase) without external API calls.
    """
    vec = encode_text(text[:8000])
    if vec.shape[0] == target_dim:
        return vec.tolist()
    if vec.shape[0] < target_dim:
        padded = np.zeros(target_dim, dtype=np.float32)
        padded[: vec.shape[0]] = vec
        norm = float(np.linalg.norm(padded))
        if norm > 0:
            padded /= norm
        return padded.tolist()
    sliced = vec[:target_dim]
    norm = float(np.linalg.norm(sliced))
    if norm > 0:
        sliced = sliced / norm
    return sliced.tolist()


def build_resume_section_texts(parsed: ParsedResume) -> dict[str, str]:
    """Constructs clean text representations of resume sections for embedding."""
    summary_text = parsed.summary or ""
    skills_text = ", ".join(parsed.skills)
    exp_text = "\n".join(
        f"{e.title} at {e.company}: {' '.join(e.bullets)}"
        for e in parsed.experience
    ).strip()
    proj_text = "\n".join(
        f"{p.name}: {p.description} {' '.join(p.bullets)} ({', '.join(p.technologies)})"
        for p in parsed.projects
    ).strip()
    edu_text = "\n".join(
        f"{ed.degree} {ed.field} {ed.institution}".strip()
        for ed in parsed.education
    ).strip()
    titles_text = ", ".join(e.title for e in parsed.experience if e.title).strip()
    full_text = "\n".join(
        part for part in [
            summary_text,
            f"Skills: {skills_text}" if skills_text else "",
            exp_text,
            proj_text,
            edu_text,
        ] if part
    ).strip() or parsed.raw_text[:6000]

    return {
        "full": full_text[:6000],
        "summary": summary_text[:2000],
        "skills": skills_text[:2000],
        "experience": exp_text[:4000],
        "projects": proj_text[:3000],
        "education": edu_text[:1500],
        "titles": titles_text[:500],
    }


def build_job_section_texts(
    job_title: str,
    job_description: str,
    reqs: JobRequirements,
) -> dict[str, str]:
    """Constructs clean text representations of job sections for embedding."""
    req_skills_text = ", ".join(reqs.required_skills or reqs.all_skills)
    edu_text = ", ".join(reqs.education_requirements) or "relevant degree or equivalent experience"
    return {
        "full": f"{job_title}\n{job_description[:6000]}".strip(),
        "title": job_title.strip() or "Target Role",
        "skills": req_skills_text or job_description[:1500],
        "education": edu_text,
    }
