-- =============================================================================
-- FILE: 007_fix_ambiguous_job_id_rpc.sql
-- PURPOSE: Fix "column reference job_id is ambiguous" in match_jobs_for_resume.
--
-- ROOT CAUSE:
--   The function declares RETURNS TABLE(job_id UUID, ...), which creates an
--   implicit PL/pgSQL output variable named "job_id". Every bare reference to
--   "job_id" inside the function body — including the conflict target
--   ON CONFLICT (resume_id, job_id) — is ambiguous between that output
--   variable and the actual table column. PostgreSQL raises error 42702.
--
-- FIX:
--   Replace ON CONFLICT (resume_id, job_id) with
--   ON CONFLICT ON CONSTRAINT matches_resume_id_job_id_key
--   This references the named unique constraint directly, so PostgreSQL never
--   needs to resolve "job_id" as a column name inside the function scope.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.match_jobs_for_resume(
  p_resume_id   UUID,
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
  -- Fetch resume owner and embedding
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

  -- Upsert top-N matches.
  -- KEY FIX: use ON CONFLICT ON CONSTRAINT instead of ON CONFLICT (col_list).
  -- Referencing the named constraint avoids the PL/pgSQL variable vs column
  -- ambiguity that arises because the function output row has a field also
  -- named "job_id".
  INSERT INTO public.matches (resume_id, job_id, user_id, similarity_score, rank)
  SELECT
    p_resume_id,
    j.id                                                  AS matched_job_id,
    v_user_id,
    (1.0 - (j.embedding <=> v_embedding))::FLOAT8        AS sim_score,
    DENSE_RANK() OVER (
      ORDER BY (j.embedding <=> v_embedding) ASC
    )::INTEGER                                            AS match_rank
  FROM public.jobs j
  WHERE
    j.is_active  = TRUE
    AND j.embedding IS NOT NULL
    AND (j.expires_at IS NULL OR j.expires_at > NOW())
  ORDER BY j.embedding <=> v_embedding
  LIMIT p_match_limit
  ON CONFLICT ON CONSTRAINT matches_resume_id_job_id_key
  DO UPDATE SET
    similarity_score = EXCLUDED.similarity_score,
    rank             = EXCLUDED.rank;

  -- Return the freshly upserted rows joined with job details.
  -- All column references here are fully table-qualified to avoid ambiguity.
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
