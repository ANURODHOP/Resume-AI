-- ═══════════════════════════════════════════════════════════════════════════
-- Migration 002 — Onboarding & Resume Management
-- Resonance AI
--
-- Changes:
--   1. Creates the `profiles` table to store onboarding data per user
--   2. Adds `is_primary` and `file_url` columns to the `resumes` table
--   3. Adds a unique partial index enforcing exactly one primary resume per user
--      at the database level — eliminates race-condition dual-primary bugs
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Profiles Table ───────────────────────────────────────────────────────
-- Stores user onboarding data collected during the wizard.
-- `id` references auth.users so the row is automatically cleaned up when
-- the Supabase user account is deleted (CASCADE DELETE).

CREATE TABLE IF NOT EXISTS public.profiles (
  id              uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name       text        NOT NULL,
  country         text        NOT NULL,
  -- NULL means the user has NOT completed onboarding yet.
  -- The middleware checks this field to decide whether to show the wizard.
  onboarded_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Enable Row Level Security — users can only read/write their own profile
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

-- Automatically bump updated_at on every update
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─── 2. Resumes Table — New Columns ──────────────────────────────────────────
-- `is_primary` — whether this resume is the "active" one used for job matching
-- `file_url`   — public or signed Supabase Storage URL for the asset

ALTER TABLE public.resumes
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS file_url   text;


-- ─── 3. Unique Partial Index — Enforce Single Primary Per User ────────────────
-- This is the critical data-integrity guarantee.
-- PostgreSQL's partial index (WHERE is_primary = true) means the uniqueness
-- constraint only applies to rows where the column is true — so a user can
-- have many resumes with is_primary = false, but never more than one with
-- is_primary = true.
--
-- Without this, application-level bugs (race conditions, partial failures)
-- could leave a user with two "active" resumes and broken job-matching state.

CREATE UNIQUE INDEX IF NOT EXISTS uq_resumes_one_primary_per_user
  ON public.resumes (user_id)
  WHERE is_primary = true;


-- ─── 4. Service Role Bypass — API uses admin client ──────────────────────────
-- The Node.js API uses the service_role key (bypasses RLS) so no additional
-- policies are needed on the `resumes` table for API-initiated operations.
-- RLS on resumes is already configured in migration 001 if present.
