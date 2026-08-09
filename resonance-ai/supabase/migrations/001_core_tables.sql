-- =============================================================================
-- FILE: 001_core_tables.sql
-- PURPOSE: Enable required extensions, create the shared updated_at trigger
--          function, and create all 6 application tables.
-- IDEMPOTENT: Yes — uses CREATE EXTENSION IF NOT EXISTS and
--             CREATE TABLE IF NOT EXISTS throughout.
-- DEPLOYMENT ORDER: Run first.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. EXTENSIONS
-- ---------------------------------------------------------------------------

-- pgvector: stores and queries high-dimensional embeddings (768-dim for
-- text-embedding-004). Placed in the `extensions` schema to keep public clean.
CREATE EXTENSION IF NOT EXISTS vector
  SCHEMA extensions;

-- uuid-ossp: kept for compatibility; gen_random_uuid() is preferred for PKs
-- but some Supabase internals still reference this extension.
CREATE EXTENSION IF NOT EXISTS "uuid-ossp"
  SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- 2. SHARED TRIGGER FUNCTION — auto-update updated_at on any row change
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. TABLE: public.profiles
-- Mirrors auth.users (1-to-1). Created automatically via trigger in file 003.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id            UUID        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name     TEXT,
  avatar_url    TEXT,
  email         TEXT        UNIQUE NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.profiles IS
  'Public-facing user profile, auto-created from auth.users on sign-up.';

-- ---------------------------------------------------------------------------
-- 4. TABLE: public.resumes
-- Stores uploaded resume files and their parsed/embedded representations.
-- embedding column uses extensions.vector(768) for text-embedding-004 output.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.resumes (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path     TEXT        NOT NULL,                 -- path in Supabase Storage bucket
  file_name        TEXT        NOT NULL,
  file_size_bytes  INTEGER     NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'pending'
                               CHECK (status IN ('pending','parsing','embedding','ready','error')),
  parsed_json      JSONB,                                -- structured output from Python parser
  embedding        extensions.vector(768),               -- text-embedding-004 vector
  error_message    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.resumes IS
  'Uploaded resume files with parsing status, structured JSON, and embedding vector.';
COMMENT ON COLUMN public.resumes.embedding IS
  'text-embedding-004 output — 768 dimensions. NULL until embedding pipeline runs.';

-- ---------------------------------------------------------------------------
-- 5. TABLE: public.jobs
-- Fetched from external APIs (JSearch / Adzuna) by Node.js cron.
-- external_id prevents duplicate ingestion across fetch cycles.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.jobs (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id      TEXT        UNIQUE,                   -- dedup key from JSearch/Adzuna
  source           TEXT        NOT NULL DEFAULT 'jsearch'
                               CHECK (source IN ('jsearch','adzuna','manual')),
  title            TEXT        NOT NULL,
  company          TEXT        NOT NULL,
  description      TEXT        NOT NULL,
  location         TEXT        NOT NULL,
  location_type    TEXT        NOT NULL DEFAULT 'onsite'
                               CHECK (location_type IN ('onsite','remote','hybrid')),
  salary_min       INTEGER,
  salary_max       INTEGER,
  salary_currency  TEXT        DEFAULT 'USD',
  apply_url        TEXT,
  embedding        extensions.vector(768),               -- embedded description
  is_active        BOOLEAN     NOT NULL DEFAULT TRUE,
  expires_at       TIMESTAMPTZ,                          -- NULL = no expiry
  fetched_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.jobs IS
  'Job postings ingested from external APIs. Embeddings added by Node.js cron.';
COMMENT ON COLUMN public.jobs.external_id IS
  'Source-system ID used to prevent duplicate ingestion.';

-- ---------------------------------------------------------------------------
-- 6. TABLE: public.matches
-- Junction table between resumes and jobs, produced by match_jobs_for_resume().
-- Composite unique key prevents duplicate match records.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.matches (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  resume_id        UUID        NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  job_id           UUID        NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  user_id          UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  similarity_score FLOAT8      NOT NULL CHECK (similarity_score >= 0 AND similarity_score <= 1),
  rank             INTEGER,                              -- DENSE_RANK() within resume's match set
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (resume_id, job_id)
);

COMMENT ON TABLE public.matches IS
  'Cosine-similarity match results between a resume embedding and job embeddings.';

-- ---------------------------------------------------------------------------
-- 7. TABLE: public.bullet_rewrites
-- Stores LLM-generated resume bullet rewrites (XYZ formula via Gemini).
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.bullet_rewrites (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  resume_id        UUID        NOT NULL REFERENCES public.resumes(id) ON DELETE CASCADE,
  user_id          UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  original_bullet  TEXT        NOT NULL,
  rewritten_bullet TEXT        NOT NULL,               -- XYZ formula output from Gemini
  xyz_score        FLOAT4      CHECK (xyz_score >= 0 AND xyz_score <= 10),
  gemini_feedback  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.bullet_rewrites IS
  'Gemini-generated XYZ-formula rewrites of individual resume bullets.';

-- ---------------------------------------------------------------------------
-- 8. TABLE: public.interview_sessions
-- Tracks end-to-end AI mock interview sessions.
-- questions/transcript stored as JSONB arrays for flexible schema evolution.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.interview_sessions (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  resume_id        UUID        REFERENCES public.resumes(id) ON DELETE SET NULL,
  job_id           UUID        REFERENCES public.jobs(id) ON DELETE SET NULL,
  status           TEXT        NOT NULL DEFAULT 'pending'
                               CHECK (status IN ('pending','active','completed','error')),
  questions        JSONB       NOT NULL DEFAULT '[]',  -- array of question strings
  transcript       JSONB       NOT NULL DEFAULT '[]',  -- array of {question, answer, confidence_score}
  ai_report        JSONB,                              -- behavioral scores, summary, recommendations
  pdf_report_path  TEXT,                              -- Supabase Storage path for PDF download
  duration_seconds INTEGER,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.interview_sessions IS
  'AI mock interview sessions with question sets, transcripts, and AI-generated reports.';
COMMENT ON COLUMN public.interview_sessions.transcript IS
  'Array of {question: TEXT, answer: TEXT, confidence_score: FLOAT} objects.';

COMMIT;
