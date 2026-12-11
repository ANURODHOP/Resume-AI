-- =============================================================================
-- FILE: 012_ml_analysis_and_saved_jobs.sql
-- PURPOSE: Add ML resume analysis history, saved jobs, and structured job
--          metadata columns while preserving all existing tables & records.
-- IDEMPOTENT: Yes
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Extend public.jobs with structured matching metadata
-- ---------------------------------------------------------------------------
ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS skills_required      JSONB       NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS experience_level     TEXT,
  ADD COLUMN IF NOT EXISTS experience_years_min INTEGER;

-- ---------------------------------------------------------------------------
-- 2. TABLE: public.resume_analyses
-- Stores explainable ML-powered resume-to-job analysis reports.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.resume_analyses (
  id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  resume_id                UUID        NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  job_id                   UUID        REFERENCES public.jobs(id) ON DELETE SET NULL,
  job_title                TEXT        NOT NULL DEFAULT 'Target Role',
  job_description          TEXT        NOT NULL,
  overall_score            FLOAT8      NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
  ats_score                FLOAT8      NOT NULL CHECK (ats_score >= 0 AND ats_score <= 100),
  skill_match_score        FLOAT8      NOT NULL CHECK (skill_match_score >= 0 AND skill_match_score <= 100),
  experience_match_score   FLOAT8      NOT NULL CHECK (experience_match_score >= 0 AND experience_match_score <= 100),
  project_relevance_score  FLOAT8      NOT NULL CHECK (project_relevance_score >= 0 AND project_relevance_score <= 100),
  education_match_score    FLOAT8      NOT NULL CHECK (education_match_score >= 0 AND education_match_score <= 100),
  semantic_similarity      FLOAT8      NOT NULL CHECK (semantic_similarity >= 0 AND semantic_similarity <= 1),
  matching_skills          JSONB       NOT NULL DEFAULT '[]',
  missing_skills           JSONB       NOT NULL DEFAULT '[]',
  partial_skills           JSONB       NOT NULL DEFAULT '[]',
  feature_vector           JSONB       NOT NULL DEFAULT '{}',
  explanation              JSONB       NOT NULL DEFAULT '{}',
  ats_details              JSONB       NOT NULL DEFAULT '{}',
  recommendations          JSONB       NOT NULL DEFAULT '[]',
  model_version            TEXT        NOT NULL DEFAULT 'unknown',
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resume_analyses_user_created
  ON public.resume_analyses (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_resume_analyses_resume_id
  ON public.resume_analyses (resume_id);

ALTER TABLE public.resume_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "resume_analyses_select_own" ON public.resume_analyses;
CREATE POLICY "resume_analyses_select_own" ON public.resume_analyses
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "resume_analyses_insert_own" ON public.resume_analyses;
CREATE POLICY "resume_analyses_insert_own" ON public.resume_analyses
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "resume_analyses_delete_own" ON public.resume_analyses;
CREATE POLICY "resume_analyses_delete_own" ON public.resume_analyses
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 3. TABLE: public.saved_jobs
-- Allows users to bookmark discovered jobs.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.saved_jobs (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  job_id     UUID        NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, job_id)
);

ALTER TABLE public.saved_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "saved_jobs_select_own" ON public.saved_jobs;
CREATE POLICY "saved_jobs_select_own" ON public.saved_jobs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "saved_jobs_insert_own" ON public.saved_jobs;
CREATE POLICY "saved_jobs_insert_own" ON public.saved_jobs
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "saved_jobs_delete_own" ON public.saved_jobs;
CREATE POLICY "saved_jobs_delete_own" ON public.saved_jobs
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

COMMIT;
