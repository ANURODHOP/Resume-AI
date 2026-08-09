-- =============================================================================
-- FILE: 004_functions_and_cron.sql
-- PURPOSE: Create all indexes and application functions.
-- (Note: pg_cron scheduling removed; orchestration will be handled by Node.js)
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. IVFFLAT COSINE SIMILARITY INDEXES
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_resumes_embedding_ivfflat
  ON public.resumes
  USING ivfflat (embedding extensions.vector_cosine_ops)
  WITH (lists = 100);

CREATE INDEX IF NOT EXISTS idx_jobs_embedding_ivfflat
  ON public.jobs
  USING ivfflat (embedding extensions.vector_cosine_ops)
  WITH (lists = 100);

-- ---------------------------------------------------------------------------
-- 2. B-TREE INDEXES
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_resumes_user_id ON public.resumes (user_id);
CREATE INDEX IF NOT EXISTS idx_resumes_status ON public.resumes (status);
CREATE INDEX IF NOT EXISTS idx_jobs_is_active ON public.jobs (is_active);
CREATE INDEX IF NOT EXISTS idx_jobs_fetched_at_desc ON public.jobs (fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_expires_at ON public.jobs (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_matches_user_id_score ON public.matches (user_id, similarity_score DESC);
CREATE INDEX IF NOT EXISTS idx_interview_sessions_user_id ON public.interview_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_interview_sessions_status ON public.interview_sessions (status);

-- ---------------------------------------------------------------------------
-- 3. FUNCTION: get_resume_embedding
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_resume_embedding(
  p_resume_id UUID
)
RETURNS extensions.vector(768)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT embedding
  FROM   public.resumes
  WHERE  id = p_resume_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. FUNCTION: match_jobs_for_resume
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_jobs_for_resume(
  p_resume_id  UUID,
  p_match_limit INT DEFAULT 10
)
RETURNS TABLE (
  job_id           UUID,
  title            TEXT,
  company          TEXT,
  location         TEXT,
  location_type    TEXT,
  similarity_score FLOAT8,
  rank             INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id  UUID;
  v_embedding extensions.vector(768);
BEGIN
  SELECT r.user_id, r.embedding
  INTO   v_user_id, v_embedding
  FROM   public.resumes r
  WHERE  r.id = p_resume_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Resume % not found', p_resume_id;
  END IF;

  IF v_embedding IS NULL THEN
    RAISE EXCEPTION 'Resume % has no embedding yet', p_resume_id;
  END IF;

  RETURN QUERY
  WITH ranked AS (
    SELECT
      j.id                                              AS job_id,
      j.title,
      j.company,
      j.location,
      j.location_type,
      (1.0 - (j.embedding <=> v_embedding))::FLOAT8  AS similarity_score,
      DENSE_RANK() OVER (
        ORDER BY (j.embedding <=> v_embedding) ASC
      )::INTEGER                                      AS rank
    FROM public.jobs j
    WHERE
      j.is_active = TRUE
      AND j.embedding IS NOT NULL
      AND (j.expires_at IS NULL OR j.expires_at > NOW())
    ORDER BY j.embedding <=> v_embedding
    LIMIT p_match_limit
  )
  INSERT INTO public.matches (resume_id, job_id, user_id, similarity_score, rank)
  SELECT p_resume_id, r.job_id, v_user_id, r.similarity_score, r.rank
  FROM   ranked r
  ON CONFLICT (resume_id, job_id)
  DO UPDATE SET
    similarity_score = EXCLUDED.similarity_score,
    rank             = EXCLUDED.rank
  RETURNING
    matches.job_id,
    (SELECT j.title    FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.company  FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.location FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.location_type FROM public.jobs j WHERE j.id = matches.job_id),
    matches.similarity_score,
    matches.rank;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. FUNCTION: cleanup_expired_jobs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cleanup_expired_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.jobs
  WHERE expires_at IS NOT NULL
  AND expires_at < NOW();

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

COMMIT;