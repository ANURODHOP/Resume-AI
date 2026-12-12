"""Pydantic v2 schemas for the ResumeAI ML & Parsing Service."""

from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator
import re


class ParseRequest(BaseModel):
    storage_path: str
    user_id: str
    resume_id: str

    @field_validator("storage_path")
    @classmethod
    def validate_storage_path(cls, v: str) -> str:
        if ".." in v or v.startswith("/"):
            raise ValueError("Invalid storage path: must be relative and must not contain '..'")
        return v


class ProcessResumeRequest(BaseModel):
    storage_path: str
    user_id: str
    resume_id: str
    api_callback_url: str

    @field_validator("storage_path")
    @classmethod
    def validate_storage_path(cls, v: str) -> str:
        if ".." in v or v.startswith("/"):
            raise ValueError("Invalid storage path: must be relative and must not contain '..'")
        return v

    @field_validator("api_callback_url")
    @classmethod
    def validate_callback_url(cls, v: str) -> str:
        if not v.startswith(("http://", "https://")):
            raise ValueError("api_callback_url must be an absolute HTTP/HTTPS URL.")
        return v


class ExperienceEntry(BaseModel):
    company: str = ""
    title: str = ""
    start_date: str = "2000-01"
    end_date: str | None = None
    duration_months: int = 0
    bullets: list[str] = Field(default_factory=list)

    @field_validator("start_date", "end_date", mode="before")
    @classmethod
    def validate_date_format(cls, v: str | None) -> str | None:
        if v is not None and not re.match(r"^\d{4}-\d{2}$", v):
            raise ValueError(f"Date '{v}' must be in YYYY-MM format")
        return v


class EducationEntry(BaseModel):
    institution: str = ""
    degree: str = ""
    field: str = ""
    graduation_year: int | None = None
    gpa: str | None = None


class ProjectEntry(BaseModel):
    name: str
    description: str = ""
    technologies: list[str] = Field(default_factory=list)
    bullets: list[str] = Field(default_factory=list)


class LayoutMetadata(BaseModel):
    file_type: Literal["pdf", "docx", "txt"] = "pdf"
    page_count: int = 1
    word_count: int = 0
    char_count: int = 0
    has_tables: bool = False
    table_count: int = 0
    has_multi_column: bool = False
    font_names: list[str] = Field(default_factory=list)
    is_scanned_pdf: bool = False
    ocr_used: bool = False
    detected_sections: list[str] = Field(default_factory=list)


class CategorizedSkills(BaseModel):
    programming_languages: list[str] = Field(default_factory=list)
    frameworks: list[str] = Field(default_factory=list)
    databases: list[str] = Field(default_factory=list)
    cloud: list[str] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    soft_skills: list[str] = Field(default_factory=list)
    domain_skills: list[str] = Field(default_factory=list)


class ParsedResume(BaseModel):
    # Backward-compatible fields expected by Node.js API & Supabase JSONB
    full_name: str = ""
    # Alias field requested in prompt specification
    name: str = ""
    email: str = ""
    phone: str | None = None
    linkedin: str | None = None
    github: str | None = None
    summary: str | None = None
    skills: list[str] = Field(default_factory=list)
    categorized_skills: CategorizedSkills = Field(default_factory=CategorizedSkills)
    experience: list[ExperienceEntry] = Field(default_factory=list)
    education: list[EducationEntry] = Field(default_factory=list)
    projects: list[ProjectEntry] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    achievements: list[str] = Field(default_factory=list)
    total_experience: float = 0.0
    layout_metadata: LayoutMetadata = Field(default_factory=LayoutMetadata)
    raw_text: str = ""


class JobRequirements(BaseModel):
    title: str = ""
    required_skills: list[str] = Field(default_factory=list)
    preferred_skills: list[str] = Field(default_factory=list)
    all_skills: list[str] = Field(default_factory=list)
    categorized_skills: CategorizedSkills = Field(default_factory=CategorizedSkills)
    min_years_experience: float | None = None
    education_requirements: list[str] = Field(default_factory=list)
    experience_level: str = "unspecified"
    key_phrases: list[str] = Field(default_factory=list)


class ATSCheckItem(BaseModel):
    name: str
    status: Literal["pass", "warn", "fail"]
    score: float
    max_score: float
    detail: str


class ATSReport(BaseModel):
    ats_score: float = Field(ge=0.0, le=100.0)
    checks: list[ATSCheckItem] = Field(default_factory=list)
    detected_sections: list[str] = Field(default_factory=list)
    missing_sections: list[str] = Field(default_factory=list)
    formatting_issues: list[str] = Field(default_factory=list)
    keyword_alignment_pct: float = 0.0
    matched_keywords: list[str] = Field(default_factory=list)
    missing_keywords: list[str] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    disclaimer: str = (
        "ATS compatibility evaluates common automated parsing heuristics (section headers, "
        "contact info, layout tables/columns, readability, and keyword alignment). "
        "Individual employer ATS platforms use varying proprietary rules."
    )


class FeatureVector(BaseModel):
    required_skill_coverage: float = Field(ge=0.0, le=1.0)
    preferred_skill_coverage: float = Field(ge=0.0, le=1.0)
    semantic_similarity: float = Field(ge=0.0, le=1.0)
    skills_semantic_similarity: float = Field(ge=0.0, le=1.0)
    experience_relevance: float = Field(ge=0.0, le=1.0)
    education_relevance: float = Field(ge=0.0, le=1.0)
    project_relevance: float = Field(ge=0.0, le=1.0)
    qualification_coverage: float = Field(ge=0.0, le=1.0)
    experience_years_ratio: float = Field(ge=0.0, le=1.0)
    title_similarity: float = Field(ge=0.0, le=1.0)
    lexical_similarity: float = Field(ge=0.0, le=1.0)
    jd_keyword_recall: float = Field(ge=0.0, le=1.0)


class FeatureContribution(BaseModel):
    feature: str
    label: str
    value: float
    impact: float
    direction: Literal["positive", "neutral", "negative"]
    explanation: str


class AnalyzeRequest(BaseModel):
    parsed_resume: ParsedResume | None = None
    resume_text: str | None = None
    job_title: str = "Target Role"
    job_description: str = Field(min_length=20)
    layout_metadata: LayoutMetadata | None = None


class JobCandidateInput(BaseModel):
    job_id: str
    title: str
    company: str = ""
    description: str


class BatchMatchRequest(BaseModel):
    parsed_resume: ParsedResume | None = None
    resume_text: str | None = None
    jobs: list[JobCandidateInput] = Field(min_length=1, max_length=100)


class BatchMatchItem(BaseModel):
    job_id: str
    overall_score: float
    ats_score: float
    skill_match_score: float
    experience_match_score: float
    semantic_similarity: float
    matching_skills: list[str]
    missing_skills: list[str]
    experience_compatibility: str
    keyword_alignment_pct: float
    match_tier: Literal["Strong Match", "Potential Match", "Weak Match"] = "Potential Match"
    model_version: str


class CareerDomainMatch(BaseModel):
    domain: str
    fit_score: float
    matching_skills: list[str] = Field(default_factory=list)


class CandidateProfileSummary(BaseModel):
    name: str = ""
    email: str = ""
    phone: str | None = None
    linkedin: str | None = None
    github: str | None = None
    summary: str | None = None
    degree_specialization: str = ""
    detected_experience_level: str = "Entry Level / Student"
    total_experience_years: float = 0.0
    internship_count: int = 0
    project_count: int = 0
    strongest_skills: list[str] = Field(default_factory=list)
    career_domains: list[CareerDomainMatch] = Field(default_factory=list)
    search_queries: list[str] = Field(default_factory=list)
    capability_summary: str = ""


class RoleRecommendation(BaseModel):
    role_title: str
    domain: str
    match_score: float
    match_tier: Literal["Strong Match", "Potential Match", "Weak Match"]
    why_qualified: str
    matching_skills: list[str] = Field(default_factory=list)
    missing_qualifications: list[str] = Field(default_factory=list)


class RecommendProfileRequest(BaseModel):
    parsed_resume: ParsedResume | None = None
    resume_text: str | None = None
    layout_metadata: LayoutMetadata | None = None


class AnalysisResponse(BaseModel):
    overall_job_match: float = Field(ge=0.0, le=100.0)
    ats_compatibility: float = Field(ge=0.0, le=100.0)
    skill_match: float = Field(ge=0.0, le=100.0)
    experience_match: float = Field(ge=0.0, le=100.0)
    project_relevance: float = Field(ge=0.0, le=100.0)
    education_match: float = Field(ge=0.0, le=100.0)
    semantic_similarity: float = Field(ge=0.0, le=1.0)
    matching_skills: list[str] = Field(default_factory=list)
    partial_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    preferred_matching_skills: list[str] = Field(default_factory=list)
    preferred_missing_skills: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    feature_vector: FeatureVector
    feature_contributions: list[FeatureContribution] = Field(default_factory=list)
    ats_report: ATSReport
    parsed_resume: ParsedResume
    job_requirements: JobRequirements
    model_info: dict[str, Any] = Field(default_factory=dict)
    disclaimer: str = (
        "This compatibility score is generated by a supervised ML model trained on labeled "
        "resume-job pairs and serves as an analytical guide—not a guarantee of interviews or hiring."
    )


class ProfileRecommendationResponse(BaseModel):
    candidate_profile: CandidateProfileSummary
    recommended_roles: list[RoleRecommendation] = Field(default_factory=list)
    resume_analysis: AnalysisResponse
    parsed_resume: ParsedResume


class EmbedRequest(BaseModel):
    text: str = Field(min_length=1, max_length=25000)
    target_dim: int = Field(default=384, ge=64, le=1536)


class EmbedResponse(BaseModel):
    embedding: list[float]
    dimension: int
    model: str


class ExtractSkillsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=50000)
    is_job_description: bool = False


class HealthResponse(BaseModel):
    status: str
    version: str
    environment: str
    model_loaded: bool
    model_version: str | None = None
    embedding_model: str
    spacy_loaded: bool
