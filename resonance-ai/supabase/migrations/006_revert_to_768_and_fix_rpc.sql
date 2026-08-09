-- =============================================================================
-- FILE: 006_revert_to_768_and_fix_rpc.sql
-- PURPOSE:
--   1. Revert embedding columns from vector(3072) back to vector(768).
--      The API now uses gemini-embedding-001 with outputDimensionality=768,
--      so the DB dimension must match.
--   2. Fix ambiguous "job_id" column reference in match_jobs_for_resume().
--      In a PL/pgSQL function that RETURNS TABLE(job_id UUID, ...), PostgreSQL
--      treats bare "job_id" in RETURNING as ambiguous between the output
--      variable and the table column. Fix: avoid RETURNING entirely and use a
--      separate SELECT after the INSERT.
-- IDEMPOTENT: Yes — uses IF NOT EXISTS, OR REPLACE, and safe USING casts.
-- DEPLOYMENT ORDER: Run after 005_resize_embedding_to_3072.sql.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Drop IVFFLAT indexes (encode the dimension, must be recreated)
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_resumes_embedding_ivfflat;
DROP INDEX IF EXISTS public.idx_jobs_embedding_ivfflat;

-- ---------------------------------------------------------------------------
-- 2. Revert embedding columns to vector(768)
--    Any existing 3072-dim vectors will be cast; NULLs pass through safely.
-- ---------------------------------------------------------------------------
ALTER TABLE public.resumes
  ALTER COLUMN embedding TYPE extensions.vector(768)
  USING embedding::extensions.vector(768);

ALTER TABLE public.jobs
  ALTER COLUMN embedding TYPE extensions.vector(768)
  USING embedding::extensions.vector(768);

-- ---------------------------------------------------------------------------
-- 3. Recreate IVFFLAT indexes for vector(768)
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
-- 4. Fix get_resume_embedding (return type back to vector(768))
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
-- 5. Fix match_jobs_for_resume
--    Root cause of "column reference job_id is ambiguous":
--      The function declares RETURNS TABLE(job_id UUID, ...). Inside PL/pgSQL,
--      any bare reference to "job_id" in a RETURNING clause is ambiguous
--      between the output row variable and the actual table column.
--    Fix: remove the RETURNING clause from the INSERT and instead run a
--      separate SELECT from public.matches after the upsert completes.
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
  v_user_id   UUID;
  v_embedding extensions.vector(768);
BEGIN
  -- Fetch the resume owner and embedding in one round-trip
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

  -- Upsert the top-N matches (no RETURNING — avoids the ambiguous job_id issue)
  INSERT INTO public.matches (resume_id, job_id, user_id, similarity_score, rank)
  SELECT
    p_resume_id,
    j.id,
    v_user_id,
    (1.0 - (j.embedding <=> v_embedding))::FLOAT8 AS similarity_score,
    DENSE_RANK() OVER (
      ORDER BY (j.embedding <=> v_embedding) ASC
    )::INTEGER AS rank
  FROM public.jobs j
  WHERE
    j.is_active   = TRUE
    AND j.embedding  IS NOT NULL
    AND (j.expires_at IS NULL OR j.expires_at > NOW())
  ORDER BY j.embedding <=> v_embedding
  LIMIT p_match_limit
  ON CONFLICT (resume_id, job_id)
  DO UPDATE SET
    similarity_score = EXCLUDED.similarity_score,
    rank             = EXCLUDED.rank;

  -- Return the freshly upserted rows with full job details via a clean SELECT
  RETURN QUERY
  SELECT
    m.job_id,
    j.title,
    j.company,
    j.location,
    j.location_type,
    m.similarity_score,
    m.rank
  FROM public.matches m
  JOIN public.jobs    j ON j.id = m.job_id
  WHERE m.resume_id = p_resume_id
  ORDER BY m.rank;
END;
$$;

COMMIT;
