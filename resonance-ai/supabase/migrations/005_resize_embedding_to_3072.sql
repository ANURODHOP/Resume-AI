-- =============================================================================
-- FILE: 005_resize_embedding_to_3072.sql
-- PURPOSE: Migrate embedding columns from vector(768) to vector(3072) to match
--          the gemini-embedding-001 model output (replacement for deprecated
--          text-embedding-004).
-- IDEMPOTENT: Yes — uses IF NOT EXISTS and OR REPLACE.
-- DEPLOYMENT ORDER: Run after 004_functions_and_cron.sql.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Drop existing IVFFLAT indexes (they encode the dimension, must be recreated)
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_resumes_embedding_ivfflat;
DROP INDEX IF EXISTS public.idx_jobs_embedding_ivfflat;

-- ---------------------------------------------------------------------------
-- 2. Alter the embedding columns to vector(3072)
--    pgvector allows ALTER COLUMN TYPE when there is no index on the column.
-- ---------------------------------------------------------------------------
ALTER TABLE public.resumes
  ALTER COLUMN embedding TYPE extensions.vector(3072)
  USING embedding::extensions.vector(3072);

ALTER TABLE public.jobs
  ALTER COLUMN embedding TYPE extensions.vector(3072)
  USING embedding::extensions.vector(3072);

-- ---------------------------------------------------------------------------
-- 3. Recreate IVFFLAT indexes for the new dimension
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
-- 4. Update the get_resume_embedding helper function
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_resume_embedding(
  p_resume_id UUID
)
RETURNS extensions.vector(3072)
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
-- 5. Update match_jobs_for_resume to use vector(3072)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_jobs_for_resume(
  p_resume_id  UUID,
  p_match_limit INT DEFAULT 10
)
RETURNS TABLE (
  out_job_id           UUID,
  out_title            TEXT,
  out_company          TEXT,
  out_location         TEXT,
  out_location_type    TEXT,
  out_similarity_score FLOAT8,
  out_rank             INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id   UUID;
  v_embedding extensions.vector(3072);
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
      (1.0 - (j.embedding <=> v_embedding))::FLOAT8    AS similarity_score,
      DENSE_RANK() OVER (
        ORDER BY (j.embedding <=> v_embedding) ASC
      )::INTEGER                                        AS rank
    FROM public.jobs j
    WHERE
      j.is_active = TRUE
      AND j.embedding IS NOT NULL
      AND (j.expires_at IS NULL OR j.expires_at > NOW())
    ORDER BY j.embedding <=> v_embedding
    LIMIT p_match_limit
  )
  INSERT INTO public.matches (resume_id, job_id, user_id, similarity_score, rank)
  SELECT p_resume_id, ranked.job_id, v_user_id, ranked.similarity_score, ranked.rank
  FROM   ranked
  ON CONFLICT (resume_id, job_id)
  DO UPDATE SET
    similarity_score = EXCLUDED.similarity_score,
    rank             = EXCLUDED.rank
  RETURNING
    matches.job_id,
    (SELECT j.title         FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.company       FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.location      FROM public.jobs j WHERE j.id = matches.job_id),
    (SELECT j.location_type FROM public.jobs j WHERE j.id = matches.job_id),
    matches.similarity_score,
    matches.rank;
END;
$$;

COMMIT;
