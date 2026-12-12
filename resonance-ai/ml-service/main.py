"""FastAPI application for ResumeAI ML, Resume Parsing, ATS Checking, and Semantic Matching."""

from __future__ import annotations

import hashlib
import hmac
import logging
import sys
import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware

from ats_checker.checker import evaluate_ats_compatibility
from config import settings
from embeddings.encoder import (
    build_job_section_texts,
    build_resume_section_texts,
    embed_for_pgvector,
    encode_texts,
    get_embedding_model,
)
from feature_engineering.features import compute_match_signals, feature_vector_to_array
from inference.predictor import ModelNotLoadedError, predictor
from profiling.profiler import classify_match_tier, recommend_profile_and_roles
from resume_parser.extractor import extract_docx_document, extract_pdf_document
from resume_parser.parser import parse_resume_document, parse_resume_text
from resume_parser.sanitizer import ResumeSanitizationError, sanitize_docx, sanitize_pdf
from schemas import (
    ATSReport,
    AnalysisResponse,
    AnalyzeRequest,
    BatchMatchItem,
    BatchMatchRequest,
    EmbedRequest,
    EmbedResponse,
    ExtractSkillsRequest,
    HealthResponse,
    ParseRequest,
    ParsedResume,
    ProcessResumeRequest,
    ProfileRecommendationResponse,
    RecommendProfileRequest,
)
from services.auth import verify_internal_secret
from services.storage import download_storage_bytes
from skill_extraction.extractor import extract_job_requirements, extract_skills_from_text, get_nlp

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
    stream=sys.stdout,
)
logger = logging.getLogger("ml-service")
VERSION = "2.0.0"


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    logger.info("Starting ResonanceAI ML Service v%s (%s)", VERSION, settings.environment)
    predictor.load()
    try:
        get_nlp()
    except Exception as exc:
        logger.warning("spaCy warm-up issue: %s", exc)
    try:
        get_embedding_model()
    except Exception as exc:
        logger.warning("SentenceTransformer warm-up issue: %s", exc)
    yield
    logger.info("ResonanceAI ML Service shutting down.")


app = FastAPI(
    title="ResonanceAI — ML & Resume Intelligence Service",
    description=(
        "Hybrid ML microservice providing PDF/DOCX resume parsing, spaCy skill extraction, "
        "Sentence Transformer embeddings, ATS compatibility analysis, and supervised ML scoring."
    ),
    version=VERSION,
    docs_url="/docs" if settings.environment == "development" else None,
    redoc_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://localhost:4000",
        "http://api:4000",
        "http://web:3000",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def _parse_bytes(file_bytes: bytes, filename: str) -> ParsedResume:
    lower = filename.lower()
    if lower.endswith(".docx"):
        sanitize_docx(file_bytes)
        doc = extract_docx_document(file_bytes)
    elif lower.endswith(".pdf"):
        sanitize_pdf(file_bytes)
        doc = extract_pdf_document(file_bytes)
    else:
        raise ResumeSanitizationError("Unsupported file format. Only PDF and DOCX are allowed.")
    return parse_resume_document(doc)


def _make_hmac_headers() -> dict[str, str]:
    ts = str(int(time.time()))
    sig = hmac.new(
        key=settings.internal_service_secret.encode("utf-8"),
        msg=ts.encode("utf-8"),
        digestmod=hashlib.sha256,
    ).hexdigest()
    return {
        "X-Internal-Secret": sig,
        "X-Request-Timestamp": ts,
        "Content-Type": "application/json",
    }


@app.get("/health", response_model=HealthResponse, tags=["Infrastructure"])
async def health_check() -> HealthResponse:
    spacy_ok = True
    try:
        get_nlp()
    except Exception:
        spacy_ok = False
    return HealthResponse(
        status="ok",
        version=VERSION,
        environment=settings.environment,
        model_loaded=predictor.loaded,
        model_version=predictor.metadata.get("model_version") if predictor.loaded else None,
        embedding_model=settings.embedding_model_name,
        spacy_loaded=spacy_ok,
    )


@app.get("/model-info", tags=["ML"])
async def model_info() -> dict:
    if not predictor.loaded:
        predictor.load()
    if not predictor.loaded:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Trained ML model is not loaded.",
        )
    return predictor.metadata


# ── Backward-compatible Supabase Storage parsing endpoints ──────────────────

@app.post(
    "/parse",
    response_model=ParsedResume,
    dependencies=[Depends(verify_internal_secret)],
    tags=["Parsing"],
)
async def parse_from_storage(request: ParseRequest) -> ParsedResume:
    try:
        raw_bytes = await download_storage_bytes(request.storage_path)
        return _parse_bytes(raw_bytes, request.storage_path)
    except ResumeSanitizationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    except Exception as exc:
        logger.error("Storage parse failed for %s: %s", request.resume_id, exc, exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


async def _run_parse_and_callback(request: ProcessResumeRequest) -> None:
    try:
        raw_bytes = await download_storage_bytes(request.storage_path)
        parsed = _parse_bytes(raw_bytes, request.storage_path)
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                request.api_callback_url,
                json=parsed.model_dump(),
                headers=_make_hmac_headers(),
            )
            resp.raise_for_status()
    except Exception as exc:
        logger.error("Background parse callback failed for %s: %s", request.resume_id, exc)


@app.post(
    "/process-resume",
    status_code=202,
    dependencies=[Depends(verify_internal_secret)],
    tags=["Parsing"],
)
async def process_resume_async(
    request: ProcessResumeRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    background_tasks.add_task(_run_parse_and_callback, request)
    return {
        "status": "accepted",
        "message": "Processing started.",
        "resume_id": request.resume_id,
    }


# ── Direct File Parsing Endpoint (for local & direct API uploads) ───────────

@app.post(
    "/parse-file",
    response_model=ParsedResume,
    dependencies=[Depends(verify_internal_secret)],
    tags=["Parsing"],
)
async def parse_uploaded_file(file: UploadFile = File(...)) -> ParsedResume:
    filename = file.filename or "resume.pdf"
    content = await file.read()
    try:
        return _parse_bytes(content, filename)
    except ResumeSanitizationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    except Exception as exc:
        logger.error("Direct parse failed for %s: %s", filename, exc, exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to parse document.",
        )


# ── NLP & Embeddings Endpoints ──────────────────────────────────────────────

@app.post(
    "/extract-skills",
    dependencies=[Depends(verify_internal_secret)],
    tags=["NLP"],
)
async def extract_skills_endpoint(request: ExtractSkillsRequest) -> dict:
    if request.is_job_description:
        reqs = extract_job_requirements(request.text)
        return reqs.model_dump()
    skills, categorized = extract_skills_from_text(request.text)
    return {"skills": skills, "categorized_skills": categorized.model_dump()}


@app.post(
    "/embed",
    response_model=EmbedResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["Embeddings"],
)
async def embed_text(request: EmbedRequest) -> EmbedResponse:
    vec = embed_for_pgvector(request.text, target_dim=request.target_dim)
    return EmbedResponse(
        embedding=vec,
        dimension=len(vec),
        model=settings.embedding_model_name,
    )


@app.post(
    "/ats-check",
    response_model=ATSReport,
    dependencies=[Depends(verify_internal_secret)],
    tags=["ATS"],
)
async def ats_check_endpoint(request: AnalyzeRequest) -> ATSReport:
    if request.parsed_resume is not None:
        parsed = request.parsed_resume
    elif request.resume_text:
        parsed = parse_resume_text(request.resume_text, layout=request.layout_metadata)
    else:
        raise HTTPException(status_code=400, detail="Provide parsed_resume or resume_text.")
    reqs = extract_job_requirements(request.job_description, job_title=request.job_title)
    return evaluate_ats_compatibility(parsed, reqs)


# ── Full Supervised ML Resume-Job Analysis & Batch Matching ─────────────────

@app.post(
    "/analyze",
    response_model=AnalysisResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["ML"],
)
async def analyze_resume(request: AnalyzeRequest) -> AnalysisResponse:
    try:
        return predictor.analyze(
            parsed_resume=request.parsed_resume,
            resume_text=request.resume_text,
            layout_metadata=request.layout_metadata,
            job_title=request.job_title,
            job_description=request.job_description,
        )
    except ModelNotLoadedError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@app.post(
    "/match-jobs",
    response_model=list[BatchMatchItem],
    dependencies=[Depends(verify_internal_secret)],
    tags=["ML"],
)
async def match_jobs_batch(request: BatchMatchRequest) -> list[BatchMatchItem]:
    try:
        predictor.ensure_loaded()
    except ModelNotLoadedError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))

    if request.parsed_resume is not None:
        parsed = request.parsed_resume
    elif request.resume_text:
        parsed = parse_resume_text(request.resume_text)
    else:
        raise HTTPException(status_code=400, detail="Provide parsed_resume or resume_text.")

    # Pre-encode resume sections once
    r_texts = build_resume_section_texts(parsed)
    r_keys = [(k, v) for k, v in r_texts.items() if v]
    r_encoded = encode_texts([v for _, v in r_keys])
    r_vecs = {k: r_encoded[idx] for idx, (k, _) in enumerate(r_keys)}

    # Pre-extract requirements & batch-encode all jobs in one pass
    job_reqs_map = {}
    j_keys: list[tuple[str, str, str]] = []
    j_texts_flat: list[str] = []
    for job in request.jobs:
        reqs = extract_job_requirements(job.description, job_title=job.title)
        job_reqs_map[job.job_id] = reqs
        sec_map = build_job_section_texts(job.title, job.description, reqs)
        for sec, txt in sec_map.items():
            if txt:
                j_keys.append((job.job_id, sec, txt))
                j_texts_flat.append(txt)

    j_encoded = encode_texts(j_texts_flat)
    j_vecs_map: dict[str, dict] = {j.job_id: {} for j in request.jobs}
    for idx, (jid, sec, _) in enumerate(j_keys):
        j_vecs_map[jid][sec] = j_encoded[idx]

    results: list[BatchMatchItem] = []
    for job in request.jobs:
        reqs = job_reqs_map[job.job_id]
        signals = compute_match_signals(
            parsed,
            job.title,
            job.description,
            reqs,
            precomputed_resume_vecs=r_vecs,
            precomputed_job_vecs=j_vecs_map[job.job_id],
        )
        arr = feature_vector_to_array(signals.features)
        score = predictor.predict_score(arr)
        ats = evaluate_ats_compatibility(parsed, reqs)

        if reqs.min_years_experience:
            if parsed.total_experience >= reqs.min_years_experience:
                exp_compat = f"Meets {int(reqs.min_years_experience)}+ yrs requirement ({parsed.total_experience} yrs)"
            else:
                exp_compat = f"Below {int(reqs.min_years_experience)}+ yrs target ({parsed.total_experience} yrs)"
        else:
            exp_compat = f"{parsed.total_experience} yrs parsed ({reqs.experience_level} level)"

        tier = classify_match_tier(
            overall_score=score,
            required_skill_coverage=signals.features.required_skill_coverage,
            matching_skills=signals.matching_skills,
            missing_skills=signals.missing_skills,
            min_years_required=reqs.min_years_experience,
            candidate_years=parsed.total_experience,
            project_relevance=signals.features.project_relevance,
            semantic_similarity=signals.features.semantic_similarity,
        )

        results.append(
            BatchMatchItem(
                job_id=job.job_id,
                overall_score=score,
                ats_score=ats.ats_score,
                skill_match_score=signals.skill_match_pct,
                experience_match_score=signals.experience_match_pct,
                semantic_similarity=signals.features.semantic_similarity,
                matching_skills=signals.matching_skills,
                missing_skills=signals.missing_skills,
                experience_compatibility=exp_compat,
                keyword_alignment_pct=ats.keyword_alignment_pct,
                match_tier=tier,
                model_version=str(predictor.metadata.get("model_version", "unknown")),
            )
        )

    results.sort(key=lambda r: r.overall_score, reverse=True)
    return results


@app.post(
    "/recommend-profile",
    response_model=ProfileRecommendationResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["ML"],
)
async def recommend_profile_endpoint(
    request: RecommendProfileRequest,
) -> ProfileRecommendationResponse:
    try:
        return recommend_profile_and_roles(
            parsed_resume=request.parsed_resume,
            resume_text=request.resume_text,
            layout_metadata=request.layout_metadata,
        )
    except ModelNotLoadedError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=settings.port, reload=settings.environment == "development")
