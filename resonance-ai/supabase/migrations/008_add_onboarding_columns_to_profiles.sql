-- =============================================================================
-- FILE: 008_add_onboarding_columns_to_profiles.sql
-- PURPOSE: Add onboarding-specific columns to the existing profiles table.
--
-- The profiles table was created in 001_core_tables.sql with a minimal schema.
-- This migration adds the columns needed for the onboarding wizard without
-- disrupting any existing data.
--
-- IDEMPOTENT: Yes — uses ADD COLUMN IF NOT EXISTS throughout.
-- DEPLOYMENT ORDER: Run after 007_fix_ambiguous_job_id_rpc.sql
-- =============================================================================

BEGIN;

-- Add country and full_name columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS country TEXT;

-- Add onboarded_at timestamp — NULL means onboarding not yet completed.
-- The Next.js middleware checks this field to decide whether to show the wizard.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS onboarded_at TIMESTAMPTZ;

-- Add is_primary and file_url to resumes if not already present
-- (These were part of migration 002_onboarding_and_resume_management.sql
--  but may not have been applied if the migration was not run)
ALTER TABLE public.resumes
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS file_url   TEXT;

-- Unique partial index — enforces only one primary resume per user at DB level.
-- This is the critical data-integrity guarantee that prevents race conditions.
CREATE UNIQUE INDEX IF NOT EXISTS uq_resumes_one_primary_per_user
  ON public.resumes (user_id)
  WHERE is_primary = true;

COMMIT;
