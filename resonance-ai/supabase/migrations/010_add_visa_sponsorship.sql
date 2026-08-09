-- =============================================================================
-- FILE: 010_add_visa_sponsorship.sql
-- PURPOSE: Add visa_sponsorship flag to jobs so Worldwide view can surface
--          only jobs internationally accessible to remote workers.
--          Populated at ingest time by inferring from job title + description.
-- IDEMPOTENT: Yes — uses ADD COLUMN IF NOT EXISTS.
-- DEPLOYMENT ORDER: Run after 009_add_country_to_jobs.sql
-- =============================================================================

BEGIN;

ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS visa_sponsorship BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
