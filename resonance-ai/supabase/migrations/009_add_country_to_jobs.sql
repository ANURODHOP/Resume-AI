-- =============================================================================
-- FILE: 009_add_country_to_jobs.sql
-- PURPOSE: Add a country column to jobs so remote jobs can be filtered by the
--          user's country (profile.country stores the same ISO country code).
-- IDEMPOTENT: Yes — uses ADD COLUMN IF NOT EXISTS.
-- DEPLOYMENT ORDER: Run after 008_add_onboarding_columns_to_profiles.sql
-- =============================================================================

BEGIN;

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS country TEXT;

COMMIT;
