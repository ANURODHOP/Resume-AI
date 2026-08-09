-- =============================================================================
-- FILE: 002_rls_policies.sql
-- PURPOSE: Enable Row Level Security on all tables and create access policies.
-- IDEMPOTENT: Yes — every policy uses DROP IF EXISTS before CREATE.
-- CRITICAL: PostgreSQL does NOT support `CREATE POLICY IF NOT EXISTS`.
--           The DROP → CREATE pattern is the only correct idempotency approach.
-- DEPLOYMENT ORDER: Run second (after 001_core_tables.sql).
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. ENABLE ROW LEVEL SECURITY
--    ALTER TABLE ... ENABLE ROW LEVEL SECURITY is idempotent in PostgreSQL.
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.resumes           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bullet_rewrites   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_sessions ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. PROFILES POLICIES
--    Users may only view and update their own profile row.
--    INSERT is handled automatically by the handle_new_user() trigger.
--    service_role always bypasses RLS, so no service_role policy is needed.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- ---------------------------------------------------------------------------
-- 3. RESUMES POLICIES
--    Full CRUD for the owning user. service_role (used by backend embedding
--    pipeline) bypasses RLS automatically — no separate policy required.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "resumes_select_own" ON public.resumes;
CREATE POLICY "resumes_select_own" ON public.resumes
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "resumes_insert_own" ON public.resumes;
CREATE POLICY "resumes_insert_own" ON public.resumes
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "resumes_update_own" ON public.resumes;
CREATE POLICY "resumes_update_own" ON public.resumes
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "resumes_delete_own" ON public.resumes;
CREATE POLICY "resumes_delete_own" ON public.resumes
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4. JOBS POLICIES
--    All authenticated users may read job listings.
--    INSERT / UPDATE / DELETE is performed exclusively by the service_role
--    (Node.js cron job), which bypasses RLS — no mutation policies needed.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "jobs_select_authenticated" ON public.jobs;
CREATE POLICY "jobs_select_authenticated" ON public.jobs
  FOR SELECT
  TO authenticated
  USING (true);

-- ---------------------------------------------------------------------------
-- 5. MATCHES POLICIES
--    Users may only read their own match records.
--    The match_jobs_for_resume() function runs as SECURITY DEFINER (service
--    context), so it can INSERT without a user-facing INSERT policy.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "matches_select_own" ON public.matches;
CREATE POLICY "matches_select_own" ON public.matches
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 6. BULLET_REWRITES POLICIES
--    Users may only read their own rewrite records.
--    INSERT is performed by the Gemini backend function (service_role).
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "bullet_rewrites_select_own" ON public.bullet_rewrites;
CREATE POLICY "bullet_rewrites_select_own" ON public.bullet_rewrites
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 7. INTERVIEW_SESSIONS POLICIES
--    Users may create, read, and update their own sessions.
--    UPDATE is intentionally broad (user can update any column they own),
--    but backend status transitions can be enforced in application logic.
--    DELETE is service_role only (e.g., admin cleanup).
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "interview_sessions_select_own" ON public.interview_sessions;
CREATE POLICY "interview_sessions_select_own" ON public.interview_sessions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "interview_sessions_insert_own" ON public.interview_sessions;
CREATE POLICY "interview_sessions_insert_own" ON public.interview_sessions
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "interview_sessions_update_own" ON public.interview_sessions;
CREATE POLICY "interview_sessions_update_own" ON public.interview_sessions
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMIT;
