-- =============================================================================
-- FILE: 003_storage_and_triggers.sql
-- PURPOSE: Create storage buckets, storage RLS policies, updated_at triggers
--          for all applicable tables, and the auth.users → profiles trigger.
-- IDEMPOTENT: Yes — buckets use ON CONFLICT DO NOTHING; triggers and storage
--             policies use DROP IF EXISTS before CREATE.
-- DEPLOYMENT ORDER: Run third (after 002_rls_policies.sql).
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. STORAGE BUCKETS
--    ON CONFLICT (id) DO NOTHING makes this idempotent on re-runs.
--    file_size_limit is in bytes: 10 MB for resumes, 50 MB for PDF reports.
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'resumes',
    'resumes',
    FALSE,                              -- private bucket: no anonymous access
    10485760,                           -- 10 MB max per file
    ARRAY['application/pdf']
  ),
  (
    'interview-reports',
    'interview-reports',
    FALSE,                              -- private bucket
    52428800,                           -- 50 MB max per PDF report
    ARRAY['application/pdf']
  )
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. STORAGE RLS POLICIES — resumes bucket
--    Files must be stored at: {user_id}/{filename}
--    storage.foldername(name)[1] extracts the first path segment (= user_id).
--    The DROP → CREATE pattern is mandatory (no IF NOT EXISTS on CREATE POLICY).
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "resumes_bucket_insert_own" ON storage.objects;
CREATE POLICY "resumes_bucket_insert_own" ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'resumes'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "resumes_bucket_select_own" ON storage.objects;
CREATE POLICY "resumes_bucket_select_own" ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'resumes'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

DROP POLICY IF EXISTS "resumes_bucket_delete_own" ON storage.objects;
CREATE POLICY "resumes_bucket_delete_own" ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'resumes'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ---------------------------------------------------------------------------
-- 3. STORAGE RLS POLICIES — interview-reports bucket
--    Users may only read their own reports. INSERT is service_role only
--    (the PDF generation backend uses the service key, bypassing RLS).
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "interview_reports_bucket_select_own" ON storage.objects;
CREATE POLICY "interview_reports_bucket_select_own" ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'interview-reports'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ---------------------------------------------------------------------------
-- 4. UPDATED_AT TRIGGERS
--    Attach the set_updated_at() function (created in file 001) to every table
--    that carries an updated_at column.
--    DROP TRIGGER IF EXISTS is idempotent.
-- ---------------------------------------------------------------------------

-- profiles
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- resumes
DROP TRIGGER IF EXISTS trg_resumes_updated_at ON public.resumes;
CREATE TRIGGER trg_resumes_updated_at
  BEFORE UPDATE ON public.resumes
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- jobs
DROP TRIGGER IF EXISTS trg_jobs_updated_at ON public.jobs;
CREATE TRIGGER trg_jobs_updated_at
  BEFORE UPDATE ON public.jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- interview_sessions (matches and bullet_rewrites have no updated_at column)
DROP TRIGGER IF EXISTS trg_interview_sessions_updated_at ON public.interview_sessions;
CREATE TRIGGER trg_interview_sessions_updated_at
  BEFORE UPDATE ON public.interview_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. AUTH USER → PROFILES TRIGGER
--    Automatically creates a profiles row when a new auth.users row is
--    inserted (e.g., via Google OAuth sign-up).
--    SECURITY DEFINER + explicit search_path prevents privilege escalation.
--    ON CONFLICT (id) DO NOTHING makes the function safe to re-run.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    -- Google OAuth stores name in raw_user_meta_data under either key
    COALESCE(
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name',
      ''
    ),
    -- Google OAuth stores avatar under either key
    COALESCE(
      NEW.raw_user_meta_data->>'avatar_url',
      NEW.raw_user_meta_data->>'picture',
      NULL
    )
  )
  ON CONFLICT (id) DO NOTHING;   -- idempotent: re-running trigger is safe
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_on_auth_user_created ON auth.users;
CREATE TRIGGER trg_on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

COMMIT;
