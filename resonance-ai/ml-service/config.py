"""Centralized settings for the ResonanceAI ML & Resume Parsing Service."""

from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    port: int = 8000
    environment: Literal["development", "production", "test"] = "development"

    # Optional Supabase integration (required only when downloading private bucket objects)
    supabase_url: str = ""
    supabase_service_role_key: str = ""

    # Optional HMAC auth for internal service-to-service calls
    internal_service_secret: str = ""

    # Document limits
    max_pdf_pages: int = 50
    max_pdf_size_mb: int = 10

    # ML & NLP configuration
    embedding_model_name: str = "sentence-transformers/all-MiniLM-L6-v2"
    spacy_model_name: str = "en_core_web_sm"
    model_dir: Path = BASE_DIR / "models"
    dataset_dir: Path = BASE_DIR / "datasets"
    evaluation_dir: Path = BASE_DIR / "evaluation" / "reports"

    @field_validator("max_pdf_size_mb")
    @classmethod
    def validate_size(cls, v: int) -> int:
        if v < 1 or v > 100:
            raise ValueError("MAX_PDF_SIZE_MB must be between 1 and 100.")
        return v

    @field_validator("max_pdf_pages")
    @classmethod
    def validate_pages(cls, v: int) -> int:
        if v < 1 or v > 500:
            raise ValueError("MAX_PDF_PAGES must be between 1 and 500.")
        return v


settings = Settings()
