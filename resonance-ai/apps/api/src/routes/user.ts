/**
 * routes/user.ts
 *
 * User profile and onboarding endpoints.
 *
 * Endpoints:
 *   POST  /api/v1/user/onboard  — saves Name + Country from Step 1 of the
 *                                 onboarding wizard; marks onboarded_at = now()
 *   GET   /api/v1/user/profile  — returns the current user's profile (used by
 *                                 the middleware to determine onboarding status)
 *   PATCH /api/v1/user/profile  — updates full_name and/or country post-onboarding
 *
 * Schema compatibility note:
 *   The profiles table was created in 001_core_tables.sql with:
 *     id, full_name, avatar_url, email (NOT NULL), created_at, updated_at
 *   Migration 008 adds: country, onboarded_at
 *   This route handles both schema states gracefully.
 */

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { isLocalMode, readLocalDb, writeLocalDb } from '../lib/localStore.js';
import { logger } from '../lib/logger.js';

export const userRouter: Router = Router();

// ─── Zod schema ───────────────────────────────────────────────────────────────
const OnboardSchema = z.object({
  fullName: z
    .string()
    .min(1, 'Full name is required')
    .max(200, 'Full name too long')
    .trim(),
  country: z
    .string()
    .min(1, 'Country is required')
    .max(100, 'Country code too long')
    .trim(),
});

// ─── POST /api/v1/user/onboard ────────────────────────────────────────────────
userRouter.post('/onboard', requireAuth, async (req: Request, res: Response) => {
  const parsed = OnboardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: parsed.error.flatten() },
    });
    return;
  }

  const { fullName, country } = parsed.data;

  if (isLocalMode()) {
    const db = readLocalDb();
    const now = new Date().toISOString();
    const existing = db.profiles[req.userId];
    db.profiles[req.userId] = {
      id: req.userId,
      email: req.userEmail,
      full_name: fullName,
      country,
      onboarded_at: now,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    writeLocalDb(db);
    res.status(200).json({ success: true });
    return;
  }

  const supabase = getSupabaseAdmin();

  // ── Step 1: Upsert base profile row ───────────────────────────────────────
  // The existing profiles table has `email TEXT NOT NULL` (from 001_core_tables.sql).
  // We must include it to satisfy the constraint when inserting a new row.
  // req.userEmail is populated by the requireAuth JWT middleware from the token payload.
  const { error: baseError } = await supabase.from('profiles').upsert(
    {
      id: req.userId,
      email: req.userEmail,
      full_name: fullName,
    },
    { onConflict: 'id', ignoreDuplicates: false },
  );

  if (baseError) {
    logger.error({ error: baseError, userId: req.userId }, 'Failed to upsert base profile');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to save profile. Please try again.' },
    });
    return;
  }

  // ── Step 2: Write country + onboarded_at (added by migration 008) ─────────
  // If migration 008 hasn't been applied yet these columns won't exist.
  // In that case we log a warning but still return success so the user isn't
  // blocked — their name is saved and they can continue uploading resumes.
  const { error: extError } = await supabase
    .from('profiles')
    .update({
      country,
      onboarded_at: new Date().toISOString(),
    })
    .eq('id', req.userId);

  if (extError) {
    logger.warn(
      { error: extError, userId: req.userId },
      '⚠️  Could not write country/onboarded_at — run migration 008 in Supabase SQL editor: ' +
      'supabase/migrations/008_add_onboarding_columns_to_profiles.sql',
    );
    // Non-fatal: proceed with partial success
    res.status(200).json({ success: true });
    return;
  }

  logger.info({ userId: req.userId, country }, 'User onboarded successfully');
  res.status(200).json({ success: true });
});

// ─── GET /api/v1/user/profile ─────────────────────────────────────────────────
// Returns the current user's profile.
// SELF-HEALING: If onboarded_at is null but the user already has a primary
// resume, we treat them as onboarded and stamp onboarded_at = NOW() so the
// middleware never loops again.
userRouter.get('/profile', requireAuth, async (req: Request, res: Response) => {
  if (isLocalMode()) {
    const db = readLocalDb();
    const now = new Date().toISOString();
    if (!db.profiles[req.userId]) {
      db.profiles[req.userId] = {
        id: req.userId,
        full_name: 'Demo Candidate',
        email: req.userEmail,
        country: 'US',
        onboarded_at: now,
        created_at: now,
        updated_at: now,
      };
      writeLocalDb(db);
    }
    res.json({ success: true, data: { profile: db.profiles[req.userId] } });
    return;
  }

  const supabase = getSupabaseAdmin();

  // ── Fetch profile (graceful fallback if migration 008 not yet applied) ────
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, country, onboarded_at, created_at')
    .eq('id', req.userId)
    .maybeSingle();

  if (error) {
    logger.error({ error, userId: req.userId }, 'Failed to fetch profile');
    // Schema cache miss (PGRST204) — fall back to minimal columns.
    // onboarded_at will be null, which triggers middleware onboarding gate.
    const { data: minProfile } = await supabase
      .from('profiles')
      .select('id, full_name, email, created_at')
      .eq('id', req.userId)
      .maybeSingle();
    res.json({ success: true, data: { profile: minProfile } });
    return;
  }

  // ── Self-healing: if onboarded_at is missing but user has a primary resume ─
  if (profile && !profile['onboarded_at']) {
    const { data: primaryResume } = await supabase
      .from('resumes')
      .select('id')
      .eq('user_id', req.userId)
      .eq('is_primary', true)
      .maybeSingle();

    if (primaryResume) {
      // User clearly finished onboarding — stamp it so the loop never fires again
      const healedAt = new Date().toISOString();
      await supabase
        .from('profiles')
        .update({ onboarded_at: healedAt })
        .eq('id', req.userId);

      logger.info({ userId: req.userId }, 'Self-healed onboarded_at for existing user with primary resume');
      res.json({
        success: true,
        data: { profile: { ...profile, onboarded_at: healedAt } },
      });
      return;
    }
  }

  res.json({ success: true, data: { profile } });
});

// ─── PATCH /api/v1/user/profile ───────────────────────────────────────────────
const PatchProfileSchema = z
  .object({
    fullName: z.string().min(1).max(200).trim().optional(),
    country: z.string().min(1).max(100).trim().optional(),
  })
  .refine((d) => d.fullName !== undefined || d.country !== undefined, {
    message: 'At least one of fullName or country is required',
  });

userRouter.patch('/profile', requireAuth, async (req: Request, res: Response) => {
  const parsed = PatchProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: parsed.error.flatten() },
    });
    return;
  }

  const updates: Record<string, string> = {};
  if (parsed.data.fullName) updates['full_name'] = parsed.data.fullName;
  if (parsed.data.country) updates['country'] = parsed.data.country;

  if (isLocalMode()) {
    const db = readLocalDb();
    const now = new Date().toISOString();
    const cur = db.profiles[req.userId] ?? {
      id: req.userId,
      full_name: null,
      email: req.userEmail,
      country: null,
      onboarded_at: now,
      created_at: now,
      updated_at: now,
    };
    if (parsed.data.fullName) cur.full_name = parsed.data.fullName;
    if (parsed.data.country) cur.country = parsed.data.country;
    cur.updated_at = now;
    db.profiles[req.userId] = cur;
    writeLocalDb(db);
    res.json({ success: true, data: { profile: cur } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', req.userId)
    .select('id, full_name, email, country, onboarded_at, created_at')
    .single();

  if (error) {
    logger.error({ error, userId: req.userId }, 'Failed to update profile');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to update profile. Please try again.' },
    });
    return;
  }

  logger.info({ userId: req.userId, updates: Object.keys(updates) }, 'Profile updated');
  res.json({ success: true, data: { profile } });
});

