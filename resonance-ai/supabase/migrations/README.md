# Resonance AI — Supabase Migration Files

## Deployment Order

Run these files **in numeric order** in the Supabase SQL Editor (or via `supabase db push`).
Each file is **standalone and idempotent** — safe to re-run without side effects.

| # | File | Description |
|---|------|-------------|
| 1 | `001_core_tables.sql` | Extensions, shared trigger function, all 6 tables |
| 2 | `002_rls_policies.sql` | Row Level Security enable + all access policies |
| 3 | `003_storage_and_triggers.sql` | Storage buckets, storage policies, `updated_at` triggers, auth user trigger |
| 4 | `004_functions_and_cron.sql` | IVFFlat + B-tree indexes, SQL functions, pg_cron schedule |

> **Note:** The old monolithic `001_initial_schema.sql` has been removed. Do not use it.

---

## Why 4 Files?

PostgreSQL does **not** support `CREATE POLICY IF NOT EXISTS`. The only idempotent
approach for policies is `DROP POLICY IF EXISTS` followed by `CREATE POLICY`.
Splitting the migration into focused files makes each concern independently
testable and easier to debug when Supabase throws an error.

---

## Idempotency Strategy by Object Type

| Object | Idempotency Pattern |
|--------|---------------------|
| Extensions | `CREATE EXTENSION IF NOT EXISTS` |
| Tables | `CREATE TABLE IF NOT EXISTS` |
| Indexes | `CREATE INDEX IF NOT EXISTS` |
| Functions | `CREATE OR REPLACE FUNCTION` |
| Triggers | `DROP TRIGGER IF EXISTS` → `CREATE TRIGGER` |
| RLS Policies | `DROP POLICY IF EXISTS` → `CREATE POLICY` |
| Storage Policies | `DROP POLICY IF EXISTS` → `CREATE POLICY` |
| Storage Buckets | `INSERT ... ON CONFLICT (id) DO NOTHING` |
| pg_cron Jobs | `cron.unschedule()` (with EXCEPTION handler) → `cron.schedule()` |

---

## File Details

### 001_core_tables.sql
- Enables `vector` and `uuid-ossp` extensions in the `extensions` schema
- Creates `public.set_updated_at()` shared trigger function
- Creates tables: `profiles`, `resumes`, `jobs`, `matches`, `bullet_rewrites`, `interview_sessions`
- `resumes.embedding` and `jobs.embedding` are `extensions.vector(768)` (text-embedding-004)

### 002_rls_policies.sql
- Enables RLS on all 6 tables
- **profiles**: SELECT + UPDATE for own row only
- **resumes**: Full CRUD for owner; service_role bypasses RLS for backend pipeline
- **jobs**: SELECT for all authenticated users; mutations are service_role only
- **matches**: SELECT own rows; INSERT is SECURITY DEFINER function only
- **bullet_rewrites**: SELECT own rows; INSERT is service_role only
- **interview_sessions**: SELECT + INSERT + UPDATE own rows; DELETE is service_role only

### 003_storage_and_triggers.sql
- Creates private storage buckets: `resumes` (10 MB PDF limit) and `interview-reports` (50 MB)
- Storage policies enforce `{user_id}/{filename}` path convention
- Attaches `set_updated_at()` trigger to `profiles`, `resumes`, `jobs`, `interview_sessions`
- Creates `handle_new_user()` trigger on `auth.users` to auto-populate `public.profiles` on Google OAuth sign-up

### 004_functions_and_cron.sql
- **IVFFlat indexes** on `resumes.embedding` and `jobs.embedding` (cosine, lists=100)
- **B-tree indexes** on all high-traffic filter/sort columns
- **`get_resume_embedding(p_resume_id)`** — returns embedding vector for a resume
- **`match_jobs_for_resume(p_resume_id, p_match_limit)`** — cosine similarity search, upserts into `matches`, returns ranked results
- **`cleanup_expired_jobs()`** — deletes expired jobs, returns row count
- **pg_cron** schedule: `cleanup_expired_jobs()` at 02:00 UTC daily (gracefully skipped if pg_cron unavailable)

---

## RLS Quick Reference

| Table | authenticated SELECT | authenticated INSERT | authenticated UPDATE | authenticated DELETE |
|-------|---------------------|---------------------|---------------------|---------------------|
| profiles | own row | ❌ (trigger) | own row | ❌ |
| resumes | own rows | own rows | own rows | own rows |
| jobs | all active | ❌ | ❌ | ❌ |
| matches | own rows | ❌ (function) | ❌ | ❌ |
| bullet_rewrites | own rows | ❌ (service_role) | ❌ | ❌ |
| interview_sessions | own rows | own rows | own rows | ❌ (service_role) |

> `service_role` always bypasses RLS — no explicit policies needed for backend operations.

---

## Storage Path Convention

Files must be uploaded to `{bucket}/{user_id}/{filename}` for storage policies to work:

```
resumes/{user_id}/resume.pdf
interview-reports/{user_id}/report-{session_id}.pdf
```

---

## pg_cron Note

pg_cron is only available on **Supabase Pro** plans. If you are on the Free tier,
call `public.cleanup_expired_jobs()` from your Node.js cron job instead. The
migration handles the missing extension gracefully with a `RAISE NOTICE`.
