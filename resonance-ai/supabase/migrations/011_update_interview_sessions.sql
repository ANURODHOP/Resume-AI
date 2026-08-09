-- =============================================================================
-- FILE: 011_update_interview_sessions.sql
-- PURPOSE: Add new columns for the text-based proctored AI Interview Platform.
-- =============================================================================

BEGIN;

ALTER TABLE public.interview_sessions
  ADD COLUMN IF NOT EXISTS answers JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS violations JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS metrics JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS report JSONB;

-- Note: The existing 'transcript' and 'ai_report' columns are retained to prevent
-- breaking legacy production data, but the new platform will use 'answers' and 'report'.

COMMIT;
