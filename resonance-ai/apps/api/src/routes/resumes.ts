/**
 * routes/resumes.ts
 *
 * All resume-related API endpoints for Resonance AI.
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │  EXISTING (preserved):                                              │
 * │    POST   /process          — trigger async parse pipeline          │
 * │    GET    /:id/matches      — fetch job matches for a resume        │
 * │    POST   /:id/rewrite      — AI bullet rewrite                     │
 * │                                                                     │
 * │  NEW (added in this migration):                                     │
 * │    GET    /                 — list all resumes for the user         │
 * │    POST   /upload           — multipart upload (multer)             │
 * │    DELETE /bulk             — bulk delete with storage purge        │
 * │    PATCH  /:id/set-active   — flip is_primary flag (transaction)    │
 * │    POST   /:id/parsed-data  — INTERNAL: Flask→Node parsed callback  │
 * └─────────────────────────────────────────────────────────────────────┘
 */

import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import axios from 'axios';
import AdmZip from 'adm-zip';
import { execSync, exec } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const execAsync = promisify(exec);

import { requireAuth } from '../middleware/auth.js';
import { requireInternalAuth } from '../middleware/internalAuth.js';
import { resumeProcessingLimit } from '../middleware/rateLimit.js';
import { logger } from '../lib/logger.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import {
  deleteLocalUpload,
  isLocalMode,
  readLocalDb,
  readLocalUpload,
  writeLocalDb,
  type LocalAnalysisRecord,
  type LocalResumeRecord,
} from '../lib/localStore.js';
import { callParserService, triggerProcessResume } from '../services/parserClient.js';
import {
  analyzeResumeWithML,
  embedTextWithML,
  matchJobsWithML,
  MlServiceError,
  parseResumeBufferWithML,
} from '../services/mlClient.js';
import { rewriteBullets, analyzeResumeForChanges, generateResumeFixes, generateUserGuidedFixes, type GuidedInput } from '../services/gemini.js';
import { v4 as uuidv4 } from 'uuid';
import {
  uploadFileToStorage,
  deleteFileFromStorage,
} from '../services/storageClient.js';
import { config } from '../config.js';
import { convertDocxToPdf, applyFixesToPdf } from '../services/documentConverter.js';

export const resumesRouter: Router = Router();

// ─── Multer Configuration ─────────────────────────────────────────────────────
// Memory storage keeps files in Buffer — no tmp disk writes needed for
// our Supabase upload pattern.  Limits are enforced here AND validated
// again per-file below for explicit error messages.

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_FILES_PER_UPLOAD = 5;
const MAX_RESUMES_PER_USER = 5;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_UPLOAD,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}. Only PDF and DOCX are allowed.`));
    }
  },
});


// ══════════════════════════════════════════════════════════════════════════════
// NEW: GET /api/v1/resumes
// ══════════════════════════════════════════════════════════════════════════════
// Returns all resume records for the authenticated user, ordered by creation
// date descending (most recent first).

resumesRouter.get('/', requireAuth, async (req: Request, res: Response) => {
  if (isLocalMode()) {
    const db = readLocalDb();
    const resumes = db.resumes
      .filter(r => r.user_id === req.userId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    res.json({ success: true, data: { resumes } });
    return;
  }

  const supabase = getSupabaseAdmin();

  const { data: resumes, error } = await supabase
    .from('resumes')
    .select(
      'id, file_name, file_url, file_size_bytes, status, is_primary, storage_path, created_at, parsed_json',
    )
    .eq('user_id', req.userId)
    .order('created_at', { ascending: false });

  if (error) {
    logger.error({ error, userId: req.userId }, 'Failed to list resumes');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to fetch resumes' },
    });
    return;
  }

  res.json({ success: true, data: { resumes } });
});


// ══════════════════════════════════════════════════════════════════════════════
// NEW: POST /api/v1/resumes/upload
// ══════════════════════════════════════════════════════════════════════════════
// Accepts up to 5 PDF/DOCX files via multipart/form-data.
// For each file:
//   1. Upload to Supabase Storage (user-namespaced path)
//   2. Insert a `resumes` DB row (is_primary = true for first ever resume)
//   3. Fire async parser pipeline (non-blocking)
// Returns array of newly-created resume asset objects.

resumesRouter.post(
  '/upload',
  requireAuth,
  upload.array('files', MAX_FILES_PER_UPLOAD),
  async (req: Request, res: Response) => {
    const files = req.files as Express.Multer.File[] | undefined;

    if (!files || files.length === 0) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_FILES', message: 'At least one file is required.' },
      });
      return;
    }

    if (isLocalMode()) {
      const db = readLocalDb();
      const userResumes = db.resumes.filter(r => r.user_id === req.userId);
      if (userResumes.length + files.length > MAX_RESUMES_PER_USER) {
        res.status(400).json({
          success: false,
          error: {
            code: 'RESUME_LIMIT_EXCEEDED',
            message: `You can upload a maximum of ${MAX_RESUMES_PER_USER} resumes. You currently have ${userResumes.length}.`,
          },
        });
        return;
      }

      const hasPrimary = userResumes.some(r => r.is_primary);
      let firstUpload = true;
      const createdResumes: LocalResumeRecord[] = [];

      for (const file of files) {
        try {
          const { storagePath, fileName, fileSizeBytes } = await uploadFileToStorage(
            file.buffer,
            file.originalname,
            file.mimetype,
            req.userId,
            file.size,
          );
          const id = uuidv4();
          const now = new Date().toISOString();
          const shouldBePrimary = !hasPrimary && firstUpload;
          firstUpload = false;

          let parsedJson: Record<string, unknown> | null = null;
          let status: LocalResumeRecord['status'] = 'ready';
          let errMsg: string | null = null;
          try {
            parsedJson = await parseResumeBufferWithML(file.buffer, fileName, file.mimetype);
          } catch (parseErr) {
            status = 'error';
            errMsg = parseErr instanceof Error ? parseErr.message : 'Failed to parse document';
          }

          const record: LocalResumeRecord = {
            id,
            user_id: req.userId,
            storage_path: storagePath,
            file_name: fileName,
            file_url: `/api/v1/resumes/${id}/file`,
            file_size_bytes: fileSizeBytes,
            status,
            is_primary: shouldBePrimary,
            parsed_json: parsedJson,
            error_message: errMsg,
            created_at: now,
            updated_at: now,
          };
          db.resumes.unshift(record);
          createdResumes.push(record);
        } catch (err) {
          logger.error({ err, fileName: file.originalname }, 'Local file upload failed');
        }
      }

      writeLocalDb(db);
      if (createdResumes.length === 0) {
        res.status(500).json({
          success: false,
          error: { code: 'ALL_UPLOADS_FAILED', message: 'All file uploads failed. Please try again.' },
        });
        return;
      }
      res.status(201).json({ success: true, data: { resumes: createdResumes } });
      return;
    }

    const supabase = getSupabaseAdmin();

    // ── Guard: enforce per-user resume cap ────────────────────────────────
    const { count: existingCount, error: countError } = await supabase
      .from('resumes')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', req.userId);

    if (countError) {
      logger.error({ countError }, 'Failed to count existing resumes');
      res.status(500).json({
        success: false,
        error: { code: 'DB_ERROR', message: 'Failed to validate resume count' },
      });
      return;
    }

    const current = existingCount ?? 0;
    if (current + files.length > MAX_RESUMES_PER_USER) {
      res.status(400).json({
        success: false,
        error: {
          code: 'RESUME_LIMIT_EXCEEDED',
          message: `You can upload a maximum of ${MAX_RESUMES_PER_USER} resumes. You currently have ${current}.`,
        },
      });
      return;
    }

    // ── Determine if user has an existing primary ─────────────────────────
    const { data: existingPrimary } = await supabase
      .from('resumes')
      .select('id')
      .eq('user_id', req.userId)
      .eq('is_primary', true)
      .maybeSingle();

    const hasPrimary = !!existingPrimary;

    // ── Process each file sequentially ────────────────────────────────────
    const createdResumes: Array<Record<string, unknown>> = [];
    let firstUpload = true;

    for (const file of files) {
      try {
        // 1. Upload to Supabase Storage
        const { storagePath, publicUrl, fileName, fileSizeBytes } =
          await uploadFileToStorage(
            file.buffer,
            file.originalname,
            file.mimetype,
            req.userId,
            file.size,
          );

        // 2. The very first file in this batch becomes primary IF no primary
        //    exists yet for this user.
        const shouldBePrimary = !hasPrimary && firstUpload;
        firstUpload = false;

        // 3. Insert DB record
        const { data: resume, error: insertError } = await supabase
          .from('resumes')
          .insert({
            user_id: req.userId,
            storage_path: storagePath,
            file_name: fileName,
            file_url: publicUrl,
            file_size_bytes: fileSizeBytes,
            status: 'pending',
            is_primary: shouldBePrimary,
          })
          .select('id, file_name, file_url, file_size_bytes, status, is_primary, storage_path, created_at')
          .single();

        if (insertError || !resume) {
          logger.error({ insertError, storagePath }, 'Failed to create resume DB record — cleaning up storage');
          // Best-effort: delete the already-uploaded file so we don't leak storage
          await deleteFileFromStorage(storagePath);
          continue; // skip this file, still process others
        }

        createdResumes.push(resume as Record<string, unknown>);

        // 4. Fire async pipeline (non-blocking — respond before parse completes)
        //    Uses the new /process-resume webhook: Flask returns 202 immediately,
        //    parses in background, then POSTs result back to our /parsed-data callback.
        void triggerProcessResume(
          resume['storage_path'] as string,
          req.userId,
          resume['id'] as string,
          config.apiSelfUrl,
        );

        // Show 'parsing' immediately so the UI reflects activity rather than staying 'pending'
        void supabase
          .from('resumes')
          .update({ status: 'parsing' })
          .eq('id', resume['id'] as string);
      } catch (err) {
        logger.error({ err, fileName: file.originalname }, 'File upload failed');
        // Continue with remaining files — partial success is acceptable
      }
    }

    if (createdResumes.length === 0) {
      res.status(500).json({
        success: false,
        error: { code: 'ALL_UPLOADS_FAILED', message: 'All file uploads failed. Please try again.' },
      });
      return;
    }

    res.status(201).json({ success: true, data: { resumes: createdResumes } });
  },
);


// ══════════════════════════════════════════════════════════════════════════════
// NEW: DELETE /api/v1/resumes/bulk
// ══════════════════════════════════════════════════════════════════════════════
// Deletes multiple resumes by ID for the authenticated user.
// Pipeline per ID:
//   1. Verify ownership
//   2. Delete from Supabase Storage (best-effort)
//   3. Delete DB record
// After bulk delete: promotes the most-recent remaining resume to primary
// if the deleted set included the primary resume.

const BulkDeleteSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'At least one ID is required').max(5),
});

resumesRouter.delete('/bulk', requireAuth, async (req: Request, res: Response) => {
  const parsed = BulkDeleteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: parsed.error.flatten() },
    });
    return;
  }

  const { ids } = parsed.data;

  if (isLocalMode()) {
    const db = readLocalDb();
    const targets = db.resumes.filter(r => r.user_id === req.userId && ids.includes(r.id));
    if (targets.length === 0) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'No matching resumes found' } });
      return;
    }
    const deletedPrimary = targets.some(r => r.is_primary);
    for (const r of targets) deleteLocalUpload(r.storage_path);
    const ownedIds = targets.map(r => r.id);
    db.resumes = db.resumes.filter(r => !ownedIds.includes(r.id));
    if (deletedPrimary) {
      const nextPrimary = db.resumes.find(r => r.user_id === req.userId && r.status === 'ready');
      if (nextPrimary) nextPrimary.is_primary = true;
    }
    writeLocalDb(db);
    res.json({ success: true, data: { deletedIds: ownedIds } });
    return;
  }

  const supabase = getSupabaseAdmin();

  // ── Fetch the target rows to verify ownership and get storage paths ───
  const { data: targetResumes, error: fetchError } = await supabase
    .from('resumes')
    .select('id, storage_path, is_primary')
    .in('id', ids)
    .eq('user_id', req.userId); // ownership check

  if (fetchError || !targetResumes) {
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to fetch resumes for deletion' },
    });
    return;
  }

  // IDs that don't belong to this user are silently excluded (not an error —
  // prevents enumeration attacks via error message differences)
  const ownedIds = targetResumes.map(r => r['id'] as string);
  const deletedPrimary = targetResumes.some(r => r['is_primary'] === true);

  if (ownedIds.length === 0) {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'No matching resumes found' },
    });
    return;
  }

  // ── Storage cleanup (best-effort — non-blocking) ───────────────────────
  for (const resume of targetResumes) {
    await deleteFileFromStorage(resume['storage_path'] as string);
  }

  // ── DB deletion ────────────────────────────────────────────────────────
  const { error: deleteError } = await supabase
    .from('resumes')
    .delete()
    .in('id', ownedIds)
    .eq('user_id', req.userId);

  if (deleteError) {
    logger.error({ deleteError, ownedIds }, 'Failed to delete resume DB records');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to delete resume records' },
    });
    return;
  }

  // ── Fallback primary promotion ─────────────────────────────────────────
  // If the deleted set included the primary resume, promote the most recently
  // created remaining resume to primary so the user always has an active one.
  if (deletedPrimary) {
    const { data: remaining } = await supabase
      .from('resumes')
      .select('id')
      .eq('user_id', req.userId)
      .eq('status', 'ready')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (remaining) {
      await supabase
        .from('resumes')
        .update({ is_primary: true })
        .eq('id', remaining['id'])
        .eq('user_id', req.userId);

      logger.info({ promotedId: remaining['id'] }, 'Promoted new primary resume after bulk delete');
    }
  }

  logger.info({ userId: req.userId, deletedCount: ownedIds.length }, 'Bulk delete complete');
  res.json({ success: true, data: { deletedIds: ownedIds } });
});


// ══════════════════════════════════════════════════════════════════════════════
// NEW: PATCH /api/v1/resumes/:id/set-active
// ══════════════════════════════════════════════════════════════════════════════
// Atomically flips the is_primary flag:
//   1. Verify ownership of the target resume
//   2. Set is_primary = false for ALL of this user's resumes
//   3. Set is_primary = true for the target resume
//   4. Trigger async re-parse of the newly active resume
//
// Steps 2 & 3 happen in the correct order to never violate the partial unique
// index (uq_resumes_one_primary_per_user) — we clear all first, then set one.

resumesRouter.patch('/:id/set-active', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  if (isLocalMode()) {
    const db = readLocalDb();
    const target = db.resumes.find(r => r.id === resumeId && r.user_id === req.userId);
    if (!target) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found' } });
      return;
    }
    for (const r of db.resumes) {
      if (r.user_id === req.userId) r.is_primary = r.id === resumeId;
    }
    writeLocalDb(db);
    res.json({ success: true, data: { resume: target } });
    return;
  }

  const supabase = getSupabaseAdmin();

  // 1. Verify ownership
  const { data: resume, error: findError } = await supabase
    .from('resumes')
    .select('id, storage_path, status')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .maybeSingle();

  if (findError || !resume) {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Resume not found' },
    });
    return;
  }

  // 2. Clear all primaries for this user (safe — uniqueness index only fires on true)
  const { error: clearError } = await supabase
    .from('resumes')
    .update({ is_primary: false })
    .eq('user_id', req.userId);

  if (clearError) {
    logger.error({ clearError, userId: req.userId }, 'Failed to clear existing primary flags');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to update primary status' },
    });
    return;
  }

  // 3. Set the target resume as primary
  const { data: updated, error: setError } = await supabase
    .from('resumes')
    .update({ is_primary: true })
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .select('id, file_name, file_url, is_primary, status, created_at')
    .single();

  if (setError || !updated) {
    logger.error({ setError, resumeId }, 'Failed to set is_primary = true');
    res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'Failed to set primary resume' },
    });
    return;
  }

  logger.info({ resumeId, userId: req.userId }, 'Primary resume updated');

  // 4. Trigger re-processing for the newly active resume (fire-and-forget)
  //    Uses the async /process-resume webhook so Node.js returns immediately.
  //    Only re-parse if the resume is in a terminal state to avoid double-processing.
  const storagePath = resume['storage_path'] as string;
  const currentStatus = resume['status'] as string;
  if (currentStatus === 'ready' || currentStatus === 'error') {
    void triggerProcessResume(
      storagePath,
      req.userId,
      resumeId,
      config.apiSelfUrl,
    );
  }

  res.json({ success: true, data: { resume: updated } });
});


// ══════════════════════════════════════════════════════════════════════════════
// NEW: POST /api/v1/resumes/:id/parsed-data   ← INTERNAL ROUTE
// ══════════════════════════════════════════════════════════════════════════════
// Callback endpoint called by the Flask parser service after it finishes
// processing a resume asynchronously.
//
// ⚠️  SECURITY: This route is protected by requireInternalAuth (HMAC) — NOT
// by requireAuth (user JWT).  Flask does not have the user's JWT.  The HMAC
// secret is the shared INTERNAL_SERVICE_SECRET that both services configure.
//
// Flask sends the parsed payload here, and this handler:
//   1. Saves parsed_json to the resumes table
//   2. Generates a text embedding via Gemini
//   3. Saves the embedding and marks status = 'ready'
//   4. Runs the job matching RPC

const ParsedDataSchema = z.object({
  full_name: z.string(),
  email: z.string(),
  phone: z.string().nullable().optional(),
  linkedin: z.string().nullable().optional(),
  summary: z.string().nullable().optional(),
  skills: z.array(z.string()).default([]),
  experience: z.array(
    z.object({
      company: z.string(),
      title: z.string(),
      start_date: z.string(),
      end_date: z.string().nullable().optional(),
      bullets: z.array(z.string()).default([]),
    }),
  ).default([]),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      field: z.string(),
      graduation_year: z.number().nullable().optional(),
    }),
  ).default([]),
  certifications: z.array(z.string()).default([]),
  raw_text: z.string(),
});

resumesRouter.post(
  '/:id/parsed-data',
  requireInternalAuth,          // ← HMAC only — no user JWT
  async (req: Request, res: Response) => {
    const resumeId = req.params['id'];
    if (!resumeId) {
      res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
      return;
    }

    const bodyParsed = ParsedDataSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
      });
      return;
    }

    const parsed = bodyParsed.data;
    const supabase = getSupabaseAdmin();

    // Verify resume record exists (guards against phantom callbacks)
    const { data: resumeRow } = await supabase
      .from('resumes')
      .select('id, user_id')
      .eq('id', resumeId)
      .maybeSingle();

    if (!resumeRow) {
      res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Resume record not found' },
      });
      return;
    }

    // Acknowledge the callback immediately so Flask isn't waiting for our
    // embedding pipeline to finish.
    res.status(202).json({ success: true });

    // ── Continue processing asynchronously ────────────────────────────────
    void (async () => {
      const updateStatus = async (
        status: string,
        extra: Record<string, unknown> = {},
      ): Promise<void> => {
        const { error } = await supabase
          .from('resumes')
          .update({ status, ...extra })
          .eq('id', resumeId);
        if (error) logger.error({ error, status, resumeId }, 'Failed to update resume status');
      };

      try {
        await updateStatus('embedding', { parsed_json: parsed });

        const textToEmbed = [
          parsed.full_name,
          parsed.summary ?? '',
          parsed.skills.join(', '),
          ...parsed.experience.map(
            (e) => `${e.title} at ${e.company}: ${e.bullets.join('. ')}`,
          ),
        ].join('\n');

        const embeddingValues = await embedTextWithML(textToEmbed, 768);
        const pgvectorLiteral = `[${embeddingValues.join(',')}]`;

        const { error: embeddingUpdateError } = await supabase
          .from('resumes')
          .update({ status: 'ready', embedding: pgvectorLiteral })
          .eq('id', resumeId);

        if (embeddingUpdateError) {
          throw new Error(`Failed to save embedding: ${embeddingUpdateError.message}`);
        }

        logger.info({ resumeId }, 'Callback pipeline complete: embedded → matching in background');

        // Run job matching RPC fire-and-forget — don't await so status='ready' is set immediately
        void supabase.rpc('match_jobs_for_resume', {
          p_resume_id: resumeId,
          p_match_limit: 20,
        }).then(({ error: matchError }) => {
          if (matchError) logger.error({ matchError, resumeId }, 'Job matching RPC failed (non-fatal)');
          else logger.info({ resumeId }, 'Job matching RPC complete');
        });
      } catch (err) {
        logger.error({ err, resumeId }, 'Callback pipeline failed');
        await updateStatus('error', {
          error_message: err instanceof Error ? err.message : 'Unknown pipeline error',
        });
      }
    })();
  },
);


// ══════════════════════════════════════════════════════════════════════════════
// EXISTING (PRESERVED): POST /api/v1/resumes/process
// ══════════════════════════════════════════════════════════════════════════════
const ProcessRequestSchema = z.object({
  storage_path: z.string().min(1),
  file_name: z.string().min(1),
  file_size_bytes: z.number().int().positive(),
});

resumesRouter.post(
  '/process',
  requireAuth,
  resumeProcessingLimit,
  async (req: Request, res: Response) => {
    const bodyParsed = ProcessRequestSchema.safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
      });
      return;
    }

    const { storage_path, file_name, file_size_bytes } = bodyParsed.data;
    const supabase = getSupabaseAdmin();

    const { data: resume, error: insertError } = await supabase
      .from('resumes')
      .insert({ user_id: req.userId, storage_path, file_name, file_size_bytes, status: 'pending' })
      .select('id')
      .single();

    if (insertError || !resume) {
      logger.error({ insertError }, 'Failed to create resume record');
      res.status(500).json({
        success: false,
        error: { code: 'DB_ERROR', message: 'Failed to create resume' },
      });
      return;
    }

    res.status(202).json({ success: true, data: { resume_id: resume.id, status: 'pending' } });

    void processResumePipeline(resume.id as string, req.userId, storage_path);
  },
);


// ══════════════════════════════════════════════════════════════════════════════
// EXISTING (PRESERVED): GET /api/v1/resumes/:id/matches
// ══════════════════════════════════════════════════════════════════════════════
resumesRouter.get('/:id/matches', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const mode = (req.query['mode'] as string) === 'local' ? 'local' : 'worldwide';

  if (isLocalMode()) {
    const db = readLocalDb();
    const resume = db.resumes.find(r => r.id === resumeId && r.user_id === req.userId);
    if (!resume || !resume.parsed_json) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found or not ready' } });
      return;
    }
    const jobs = db.jobs.filter(j => j.is_active).slice(0, 20);
    if (jobs.length === 0) {
      res.json({ success: true, data: { matches: [] } });
      return;
    }
    try {
      const mlScored = await matchJobsWithML({
        parsed_resume: resume.parsed_json,
        jobs: jobs.map(j => ({ id: j.id, job_id: j.id, title: j.title, company: j.company, description: j.description })),
      });
      const jobMap = new Map(jobs.map(j => [j.id, j]));
      const matches = mlScored.map((m, idx) => ({
        id: `${resumeId}-${String(m['job_id'])}`,
        similarity_score: Number(m['overall_score'] ?? 0) / 100,
        rank: idx + 1,
        ml_details: m,
        job: jobMap.get(String(m['job_id'])) ?? null,
      }));
      res.json({ success: true, data: { matches } });
    } catch {
      res.json({ success: true, data: { matches: [] } });
    }
    return;
  }

  const supabase = getSupabaseAdmin();

  const { data: resume } = await supabase
    .from('resumes')
    .select('id')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (!resume) {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Resume not found' },
    });
    return;
  }

  const { data: rawMatches, error } = await supabase
    .from('matches')
    .select(
      'id, similarity_score, rank, job:jobs(id, title, company, location, location_type, country, salary_min, salary_max, salary_currency, apply_url)',
    )
    .eq('resume_id', resumeId)
    .order('similarity_score', { ascending: false })
    .limit(20);

  if (error) {
    res.status(500).json({ success: false, error: { code: 'DB_ERROR' } });
    return;
  }

  type JobRow = { country: string | null; salary_currency: string | null; [key: string]: unknown };
  type MatchRow = { job: JobRow | null; [key: string]: unknown };

  let matches: MatchRow[] = (rawMatches ?? []) as unknown as MatchRow[];

  if (mode === 'local') {
    const { data: profile } = await supabase
      .from('profiles')
      .select('country')
      .eq('id', req.userId)
      .single();
    const userCountry = (profile?.['country'] as string | null | undefined)?.toUpperCase() ?? null;
    if (userCountry) {
      matches = matches.filter(
        (m) => m.job?.country?.toUpperCase() === userCountry,
      );
    }
  }

  res.json({ success: true, data: { matches } });
});


// ══════════════════════════════════════════════════════════════════════════════
// EXISTING (PRESERVED): POST /api/v1/resumes/:id/rewrite
// ══════════════════════════════════════════════════════════════════════════════
const RewriteRequestSchema = z.object({
  bullets:        z.array(z.string().min(1)).min(1).max(20),
  jobDescription: z.string().max(5000).optional(),
  notes:          z.string().max(500).optional(),
});

resumesRouter.post('/:id/rewrite', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const bodyParsed = RewriteRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
    });
    return;
  }

  if (isLocalMode()) {
    res.status(400).json({
      success: false,
      error: { code: 'OPTIONAL_GEMINI_FEATURE', message: 'AI rewrite is an optional Gemini feature and is not available in local mode.' },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume } = await supabase
    .from('resumes')
    .select('id')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (!resume) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } });
    return;
  }

  try {
    const rewriteResult = await rewriteBullets(bodyParsed.data.bullets, {
      jobDescription: bodyParsed.data.jobDescription,
      notes:          bodyParsed.data.notes,
    });

    const insertPayload = rewriteResult.rewrites.map(r => ({
      resume_id:       resumeId,
      user_id:         req.userId,
      original_bullet: r.original,
      rewritten_bullet: r.rewritten,
      xyz_score:       r.xyz_score,
      gemini_feedback: r.feedback,
    }));

    await supabase.from('bullet_rewrites').insert(insertPayload);

    res.json({ success: true, data: rewriteResult });
  } catch (err) {
    logger.error({ err, resumeId }, 'Bullet rewrite failed');
    res.status(500).json({
      success: false,
      error: { code: 'AI_ERROR', message: (err instanceof Error ? err.message : 'Rewrite service unavailable') },
    });
  }
});

// ── POST /api/v1/resumes/:id/full-review ──────────────────────────────────────
const FullReviewRequestSchema = z.object({
  jobDescription: z.string().max(5000).optional(),
  notes:          z.string().max(500).optional(),
});

resumesRouter.post('/:id/full-review', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const bodyParsed = FullReviewRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
    });
    return;
  }

  if (isLocalMode()) {
    res.status(400).json({
      success: false,
      error: { code: 'OPTIONAL_GEMINI_FEATURE', message: 'AI full-review is an optional Gemini feature and is not available in local mode.' },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume } = await supabase
    .from('resumes')
    .select('id, parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (!resume) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } });
    return;
  }

  if (!resume['parsed_json']) {
    res.status(400).json({ success: false, error: { code: 'NOT_READY', message: 'Resume has not been parsed yet. Please wait for processing to complete.' } });
    return;
  }

  // Convert parsed_json to plain text for Gemini
  const parsed = resume['parsed_json'] as Record<string, unknown>;
  const lines: string[] = [];

  if (parsed['summary']) lines.push(`SUMMARY\n${String(parsed['summary'])}\n`);

  const experience = parsed['experience'] as Array<{ title?: string; company?: string; duration?: string; bullets?: string[] }> | undefined;
  if (experience?.length) {
    lines.push('EXPERIENCE');
    experience.forEach(exp => {
      lines.push(`${exp.title ?? ''} at ${exp.company ?? ''} (${exp.duration ?? ''})`);
      exp.bullets?.forEach(b => lines.push(`  • ${b}`));
    });
    lines.push('');
  }

  const education = parsed['education'] as Array<{ degree?: string; institution?: string; year?: string }> | undefined;
  if (education?.length) {
    lines.push('EDUCATION');
    education.forEach(e => lines.push(`${e.degree ?? ''} — ${e.institution ?? ''} (${e.year ?? ''})`));
    lines.push('');
  }

  const skills = parsed['skills'] as string[] | undefined;
  if (skills?.length) {
    lines.push(`SKILLS\n${skills.join(', ')}\n`);
  }

  const resumeText = lines.join('\n');

  try {
    const analysis = await analyzeResumeForChanges(resumeText, {
      jobDescription: bodyParsed.data.jobDescription,
      notes:          bodyParsed.data.notes,
    });

    res.json({ success: true, data: { analysis } });
  } catch (err) {
    logger.error({ err, resumeId }, 'Full resume review failed');
    res.status(500).json({
      success: false,
      error: { code: 'AI_ERROR', message: (err instanceof Error ? err.message : 'Review service unavailable') },
    });
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// POST /api/v1/resumes/:id/auto-fix
// ══════════════════════════════════════════════════════════════════════════════
// Accepts the analysis the client already has (saves a second Gemini call).
// Fetches parsed_json, builds plain resume text, calls generateResumeFixes,
// and returns concrete Before → After pairs for every critical/recommended issue.

const ContextSchema = z.object({
  yearsOfExperience: z.string().optional(),
  currentJobTitle:   z.string().optional(),
  companies:         z.string().optional(),
  metrics:           z.string().optional(),
  skills:            z.string().optional(),
  education:         z.string().optional(),
  targetRole:        z.string().optional(),
  careerGapReason:   z.string().optional(),
}).optional();

const AutoFixRequestSchema = z.object({
  analysis: z.object({
    overall_score: z.number(),
    summary:       z.string(),
    sections: z.array(z.object({
      name:    z.string(),
      score:   z.number(),
      changes: z.array(z.object({
        priority:   z.enum(['critical', 'recommended', 'optional']),
        location:   z.string(),
        issue:      z.string(),
        suggestion: z.string(),
      })),
    })),
  }),
  context: ContextSchema,
});

resumesRouter.post('/:id/auto-fix', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const bodyParsed = AutoFixRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
    });
    return;
  }

  if (isLocalMode()) {
    res.status(400).json({
      success: false,
      error: { code: 'OPTIONAL_GEMINI_FEATURE', message: 'This optional Gemini feature is not available in local mode.' },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume } = await supabase
    .from('resumes')
    .select('id, parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (!resume || !resume['parsed_json']) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found or not yet parsed.' } });
    return;
  }

  // Build plain-text resume from parsed_json (same as full-review route)
  const parsed = resume['parsed_json'] as Record<string, unknown>;
  const lines: string[] = [];
  if (parsed['summary']) lines.push(`SUMMARY\n${String(parsed['summary'])}\n`);
  const experience = parsed['experience'] as Array<{ title?: string; company?: string; duration?: string; start_date?: string; end_date?: string; bullets?: string[] }> | undefined;
  if (experience?.length) {
    lines.push('EXPERIENCE');
    experience.forEach(exp => {
      const period = exp.duration ?? `${exp.start_date ?? ''} – ${exp.end_date ?? 'Present'}`;
      lines.push(`${exp.title ?? ''} at ${exp.company ?? ''} (${period})`);
      exp.bullets?.forEach(b => lines.push(`  • ${b}`));
    });
    lines.push('');
  }
  const education = parsed['education'] as Array<{ degree?: string; institution?: string; year?: string; graduation_year?: number }> | undefined;
  if (education?.length) {
    lines.push('EDUCATION');
    education.forEach(e => lines.push(`${e.degree ?? ''} — ${e.institution ?? ''} (${e.year ?? e.graduation_year ?? ''})`));
    lines.push('');
  }
  const skills = parsed['skills'] as string[] | undefined;
  if (skills?.length) lines.push(`SKILLS\n${skills.join(', ')}\n`);
  const resumeText = lines.join('\n');

  try {
    const fixResult = await generateResumeFixes(
      resumeText,
      bodyParsed.data.analysis,
      bodyParsed.data.context ?? undefined,
    );
    res.json({ success: true, data: fixResult });
  } catch (err) {
    logger.error({ err, resumeId }, 'Auto-fix failed');
    res.status(500).json({
      success: false,
      error: { code: 'AI_ERROR', message: err instanceof Error ? err.message : 'Auto-fix service unavailable' },
    });
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// POST /api/v1/resumes/:id/guided-fix
// ══════════════════════════════════════════════════════════════════════════════
// Like auto-fix but each issue is accompanied by raw user-provided context.
// Gemini uses the user_input as the source of truth — no generic placeholders.
// Skipped issues (empty user_input) are still passed so Gemini can make a
// best-effort fix from the existing resume text alone.

const GuidedFixRequestSchema = z.object({
  guidedInputs: z.array(z.object({
    issue:      z.string().min(1),
    suggestion: z.string().min(1),
    location:   z.string().min(1),
    section:    z.string().min(1),
    user_input: z.string(),
  })).min(1).max(30),
  context: ContextSchema,
});

resumesRouter.post('/:id/guided-fix', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const bodyParsed = GuidedFixRequestSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() },
    });
    return;
  }

  if (isLocalMode()) {
    res.status(400).json({
      success: false,
      error: { code: 'OPTIONAL_GEMINI_FEATURE', message: 'This optional Gemini feature is not available in local mode.' },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume } = await supabase
    .from('resumes')
    .select('id, parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (!resume || !resume['parsed_json']) {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Resume not found or not yet parsed.' },
    });
    return;
  }

  // Build plain-text resume from parsed_json (same as auto-fix route)
  const parsedJson = resume['parsed_json'] as Record<string, unknown>;
  const lines: string[] = [];
  if (parsedJson['summary']) lines.push(`SUMMARY\n${String(parsedJson['summary'])}\n`);
  const experience = parsedJson['experience'] as Array<{ title?: string; company?: string; duration?: string; start_date?: string; end_date?: string; bullets?: string[] }> | undefined;
  if (experience?.length) {
    lines.push('EXPERIENCE');
    experience.forEach(exp => {
      const period = exp.duration ?? `${exp.start_date ?? ''} – ${exp.end_date ?? 'Present'}`;
      lines.push(`${exp.title ?? ''} at ${exp.company ?? ''} (${period})`);
      exp.bullets?.forEach(b => lines.push(`  • ${b}`));
    });
    lines.push('');
  }
  const education = parsedJson['education'] as Array<{ degree?: string; institution?: string; year?: string; graduation_year?: number }> | undefined;
  if (education?.length) {
    lines.push('EDUCATION');
    education.forEach(e => lines.push(`${e.degree ?? ''} — ${e.institution ?? ''} (${e.year ?? e.graduation_year ?? ''})`));
    lines.push('');
  }
  const skills = parsedJson['skills'] as string[] | undefined;
  if (skills?.length) lines.push(`SKILLS\n${skills.join(', ')}\n`);
  const resumeText = lines.join('\n');

  try {
    const fixResult = await generateUserGuidedFixes(
      resumeText,
      bodyParsed.data.guidedInputs as GuidedInput[],
      bodyParsed.data.context ?? undefined,
    );
    res.json({ success: true, data: fixResult });
  } catch (err) {
    logger.error({ err, resumeId }, 'Guided fix failed');
    res.status(500).json({
      success: false,
      error: { code: 'AI_ERROR', message: err instanceof Error ? err.message : 'Guided fix service unavailable' },
    });
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// PATCH /api/v1/resumes/:id/apply-fixes
// ══════════════════════════════════════════════════════════════════════════════
// Takes an array of {original_text, fixed_text} pairs and applies them in-place
// to parsed_json (summary & experience bullets) using exact-then-fuzzy matching.
// Saves the updated parsed_json back to Supabase.

const ApplyFixesBodySchema = z.object({
  fixes: z.array(z.object({
    original_text: z.string().min(1),
    fixed_text:    z.string().min(1),
    section:       z.string().optional(),
    location:      z.string().optional(),
    priority:      z.enum(['critical', 'recommended', 'optional']).optional(),
  })).min(1),
});

/** Returns how many fixes were actually applied. */
function applyFixesToParsed(
  parsed: Record<string, unknown>,
  fixes: Array<{ original_text: string; fixed_text: string }>,
): number {
  let applied = 0;

  for (const fix of fixes) {
    const orig  = fix.original_text.trim();
    const fixed = fix.fixed_text.trim();
    if (!orig || !fixed) continue;

    let didApply = false;

    // ── 1. Try to replace in summary ─────────────────────────────────────
    if (!didApply && typeof parsed['summary'] === 'string') {
      const s   = parsed['summary'] as string;
      const idx = s.indexOf(orig);
      if (idx !== -1) {
        parsed['summary'] = s.slice(0, idx) + fixed + s.slice(idx + orig.length);
        didApply = true;
      }
    }

    // ── 2. Try to replace in experience bullets ───────────────────────────
    const experience = parsed['experience'] as Array<{ bullets?: string[] }> | undefined;
    if (!didApply && experience) {
      const origLower = orig.toLowerCase();
      const origWords = new Set(origLower.split(/\s+/).filter(w => w.length > 2));

      search: for (const exp of experience) {
        const bullets = exp.bullets;
        if (!bullets) continue;
        for (let i = 0; i < bullets.length; i++) {
          const bullet = bullets[i];
          if (!bullet) continue;
          // Exact substring match
          if (bullet.includes(orig)) {
            bullets[i] = bullet.replace(orig, fixed);
            didApply = true;
            break search;
          }
          // Fuzzy: ≥65% of content words from original appear in bullet
          if (orig.length > 12 && bullet.length > 12) {
            const bulletWords = bullet.toLowerCase().split(/\s+/);
            const hits = bulletWords.filter(w => origWords.has(w)).length;
            if (hits / Math.max(bulletWords.length, 1) >= 0.65) {
              bullets[i] = fixed;
              didApply = true;
              break search;
            }
          }
        }
      }
    }

    if (didApply) applied++;
  }

  return applied;
}

resumesRouter.patch('/:id/apply-fixes', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  const bodyParsed2 = ApplyFixesBodySchema.safeParse(req.body);
  if (!bodyParsed2.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_BODY', message: bodyParsed2.error.flatten() } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume2, error: fetchErr } = await supabase
    .from('resumes')
    .select('id, parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (fetchErr || !resume2 || !resume2['parsed_json']) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found or not yet parsed.' } });
    return;
  }

  // Deep-copy so mutations don't touch the original reference
  const updatedParsed = JSON.parse(JSON.stringify(resume2['parsed_json'])) as Record<string, unknown>;
  const applied = applyFixesToParsed(updatedParsed, bodyParsed2.data.fixes);

  if (applied === 0) {
    res.json({ success: true, data: { applied: 0, message: 'No matching text found — parsed_json unchanged.' } });
    return;
  }

  const { error: updateErr } = await supabase
    .from('resumes')
    .update({ parsed_json: updatedParsed, updated_at: new Date().toISOString() })
    .eq('id', resumeId)
    .eq('user_id', req.userId);

  if (updateErr) {
    logger.error({ updateErr, resumeId }, 'Failed to save applied fixes');
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message: 'Failed to save fixes.' } });
    return;
  }

  logger.info({ resumeId, applied, total: bodyParsed2.data.fixes.length }, 'Fixes applied to parsed_json');
  res.json({ success: true, data: { applied, total: bodyParsed2.data.fixes.length } });
});


// ══════════════════════════════════════════════════════════════════════════════
// GET /api/v1/resumes/:id/download-resume
// ══════════════════════════════════════════════════════════════════════════════
// Generates a professionally-formatted .docx from the current parsed_json
// and streams it as an attachment download.

import {
  Document   as DocxDocument,
  Packer     as DocxPacker,
  Paragraph  as DocxParagraph,
  TextRun    as DocxTextRun,
  AlignmentType as DocxAlign,
  BorderStyle   as DocxBorderStyle,
  HeadingLevel  as DocxHeadingLevel,
  convertInchesToTwip,
} from 'docx';

interface ParsedExperience {
  title?: string; company?: string;
  start_date?: string; end_date?: string; duration?: string;
  bullets?: string[];
}
interface ParsedEducation {
  degree?: string; field?: string; institution?: string;
  year?: string; graduation_year?: number;
}

async function buildResumeDocx(parsed: Record<string, unknown>): Promise<Buffer> {
  const children: DocxParagraph[] = [];
  const sectionGap = { before: 280, after: 140 };

  const sectionHeader = (text: string) =>
    new DocxParagraph({
      children: [new DocxTextRun({ text, bold: true, size: 22, allCaps: true, color: '2d2d4e' })],
      spacing: sectionGap,
      border: { bottom: { style: DocxBorderStyle.SINGLE, size: 8, color: '7c3aed', space: 4 } },
    });

  // Safe extraction helper
  const contactObj = (parsed['contact'] && typeof parsed['contact'] === 'object')
    ? (parsed['contact'] as Record<string, unknown>)
    : {};

  const name = String(
    parsed['full_name'] ?? parsed['name'] ?? contactObj['name'] ?? contactObj['full_name'] ?? 'Resume'
  );

  const title = parsed['title'] ?? parsed['current_title'] ?? contactObj['title'];

  children.push(
    new DocxParagraph({
      children: [new DocxTextRun({ text: name, bold: true, size: 44, color: '1a1a2e' })],
      alignment: DocxAlign.CENTER,
      spacing: { after: 40 },
    }),
  );

  if (title) {
    children.push(
      new DocxParagraph({
        children: [new DocxTextRun({ text: String(title), bold: true, size: 24, color: '6d28d9' })],
        alignment: DocxAlign.CENTER,
        spacing: { after: 80 },
      }),
    );
  }

  const contactParts = [
    parsed['email'] ?? contactObj['email'],
    parsed['phone'] ?? contactObj['phone'],
    parsed['location'] ?? contactObj['location'] ?? contactObj['address'],
    parsed['linkedin'] ?? contactObj['linkedin'],
    parsed['github'] ?? contactObj['github'],
    parsed['website'] ?? contactObj['website'],
  ].filter(Boolean).map(String);

  if (contactParts.length > 0) {
    children.push(
      new DocxParagraph({
        children: [new DocxTextRun({ text: contactParts.join('  ·  '), size: 19, color: '555577' })],
        alignment: DocxAlign.CENTER,
        spacing: { after: 60 },
        border: { bottom: { style: DocxBorderStyle.SINGLE, size: 8, color: 'ddddee', space: 4 } },
      }),
    );
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  const summary = parsed['summary'];
  if (summary) {
    children.push(sectionHeader('Professional Summary'));
    children.push(
      new DocxParagraph({
        children: [new DocxTextRun({ text: String(summary), size: 20, italics: true, color: '333344' })],
        spacing: { after: 80 },
        indent: { left: convertInchesToTwip(0.1) },
      }),
    );
  }

  // ── Experience ────────────────────────────────────────────────────────────
  const experience = parsed['experience'] as ParsedExperience[] | undefined;
  if (experience?.length) {
    children.push(sectionHeader('Work Experience'));
    for (const exp of experience) {
      const dateStr = exp.duration
        ?? (exp.start_date ? `${exp.start_date} – ${exp.end_date ?? 'Present'}` : '');

      children.push(
        new DocxParagraph({
          children: [
            new DocxTextRun({ text: exp.title ?? '', bold: true, size: 22, color: '1a1a2e' }),
            ...(exp.company ? [new DocxTextRun({ text: `  ·  ${exp.company}`, size: 21, color: '444466' })] : []),
            ...(dateStr ? [new DocxTextRun({ text: `  ·  ${dateStr}`, size: 19, color: '888899', italics: true })] : []),
          ],
          spacing: { before: 160, after: 60 },
        }),
      );

      for (const bullet of exp.bullets ?? []) {
        children.push(
          new DocxParagraph({
            bullet: { level: 0 },
            children: [new DocxTextRun({ text: bullet, size: 20, color: '222233' })],
            spacing: { after: 40 },
            indent: { left: convertInchesToTwip(0.25), hanging: convertInchesToTwip(0.12) },
          }),
        );
      }
    }
  }

  // ── Education ─────────────────────────────────────────────────────────────
  const education = parsed['education'] as ParsedEducation[] | undefined;
  if (education?.length) {
    children.push(sectionHeader('Education'));
    for (const edu of education) {
      const degreeText = [edu.degree, edu.field ? `in ${edu.field}` : ''].filter(Boolean).join(' ');
      const yearText   = edu.year ?? (edu.graduation_year ? String(edu.graduation_year) : '');
      children.push(
        new DocxParagraph({
          children: [
            new DocxTextRun({ text: degreeText, bold: true, size: 22, color: '1a1a2e' }),
            ...(edu.institution ? [new DocxTextRun({ text: `  ·  ${edu.institution}`, size: 21, color: '444466' })] : []),
            ...(yearText ? [new DocxTextRun({ text: `  ·  ${yearText}`, size: 19, color: '888899', italics: true })] : []),
          ],
          spacing: { before: 120, after: 60 },
        }),
      );
    }
  }

  // ── Skills ────────────────────────────────────────────────────────────────
  const skills = parsed['skills'] as string[] | undefined;
  if (skills?.length) {
    children.push(sectionHeader('Skills'));
    children.push(
      new DocxParagraph({
        children: [new DocxTextRun({ text: skills.join('  ·  '), size: 20, color: '222233' })],
        spacing: { after: 80 },
      }),
    );
  }

  // ── Certifications ────────────────────────────────────────────────────────
  const certs = parsed['certifications'] as string[] | undefined;
  if (certs?.length) {
    children.push(sectionHeader('Certifications'));
    for (const cert of certs) {
      children.push(
        new DocxParagraph({
          bullet: { level: 0 },
          children: [new DocxTextRun({ text: cert, size: 20, color: '222233' })],
          spacing: { after: 40 },
        }),
      );
    }
  }

  const doc = new DocxDocument({
    creator: 'Resonance AI',
    title: name,
    description: 'Resume generated by Resonance AI — Check & Fix',
    styles: {
      default: {
        document: {
          run: { font: 'Calibri' },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          margin: {
            top:    convertInchesToTwip(0.75),
            bottom: convertInchesToTwip(0.75),
            left:   convertInchesToTwip(0.9),
            right:  convertInchesToTwip(0.9),
          },
        },
      },
      children,
    }],
  });

  return DocxPacker.toBuffer(doc);
}

// ══════════════════════════════════════════════════════════════════════════════
// DOCX / PDF Output Engine — Run-level XML Surgery
//
// DESIGN PRINCIPLES:
//   • Never recreate the resume from scratch.
//   • Only replace text that corresponds to approved fixes.
//   • Preserve all formatting: paragraph styles, run properties (bold,
//     italic, underline, font, size, color), tables, images, hyperlinks,
//     numbering, and page layout.
//   • Output format must match input format (PDF→PDF, DOCX→DOCX).
//
// MATCHING STRATEGY (deterministic, no AI):
//   1. Exact substring match
//   2. Normalized whitespace match (collapse runs of whitespace)
//   3. Fuzzy regex match (allow flexible whitespace between words)
//   4. Skip the fix if confidence is below threshold (never corrupt)
// ══════════════════════════════════════════════════════════════════════════════

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

function unescapeXml(escaped: string): string {
  return escaped
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface TextFix {
  original_text: string;
  fixed_text:    string;
}

interface FixReport {
  applied: string[];
  skipped: Array<{ label: string; reason: string }>;
}

/**
 * Normalizes string for flexible matching:
 * - Deconstructs accents and normalizes Unicode
 * - Replaces smart quotes and flexible dash chars
 * - Removes leading bullet points, symbols, numbering
 * - Collapses consecutive whitespace
 */
function normalizeForMatch(str: string): string {
  return str
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^[\s\u2022\u25cf\u25cb\u25a0\u2013\u2014\-\*\d\.\)\:]+/, '')
    .replace(/[\u201c\u201d\u2018\u2019`"'"']/g, "'")
    .replace(/[\u2013\u2014\u2212\u00ad]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Calculates word overlap and maximum consecutive word matches.
 */
function computeSimilarity(target: string, candidate: string): { score: number; consecutiveWords: number } {
  const targetWords = target.split(' ').filter(w => w.length > 1);
  const candWords = candidate.split(' ').filter(w => w.length > 1);
  if (targetWords.length === 0 || candWords.length === 0) return { score: 0, consecutiveWords: 0 };

  const candSet = new Set(candWords);
  const common = targetWords.filter(w => candSet.has(w)).length;
  const score = common / targetWords.length;

  let maxConsecutive = 0;
  const candStr = candWords.join(' ');
  const checkMax = Math.min(targetWords.length, 8);
  for (let len = checkMax; len >= 3; len--) {
    for (let start = 0; start <= targetWords.length - len; start++) {
      const phrase = targetWords.slice(start, start + len).join(' ');
      if (candStr.includes(phrase)) {
        maxConsecutive = Math.max(maxConsecutive, len);
        break;
      }
    }
    if (maxConsecutive > 0) break;
  }

  return { score, consecutiveWords: maxConsecutive };
}

function applyTextFixesToXml(xml: string, fixes: TextFix[]): { xml: string; report: FixReport } {
  const report: FixReport = { applied: [], skipped: [] };

  // Split XML into paragraphs (<w:p>...</w:p>) and non-paragraphs
  const parts = xml.split(/(<w:p[\s>][\s\S]*?<\/w:p>)/);

  // Pre-extract plain text for each paragraph (merging all <w:t> content across runs)
  const pTexts = parts.map((part, index) => {
    if (index % 2 === 0) return '';
    const tMatches = [...part.matchAll(/<w:t([^>]*)>([^<]*)<\/w:t>/g)];
    return unescapeXml(tMatches.map(m => m[2]).join(''));
  });

  for (const fix of fixes) {
    const orig = fix.original_text.trim();
    const repl = fix.fixed_text.trim();
    if (!orig || !repl || orig === repl) continue;

    const label = orig.length > 60 ? orig.substring(0, 57) + '...' : orig;
    let found = false;
    let maxSimilarity = 0;
    const normOrig = normalizeForMatch(orig);

    for (let i = 1; i < parts.length && !found; i += 2) {
      let concat = '';
      let j = i;

      while (j < parts.length && !found) {
        if (j % 2 === 0) { j++; continue; }
        concat += pTexts[j]!;

        let matchIdx = -1;
        let matchLen = 0;

        // ── TIER 1: Exact substring match ──────────────────────────────────
        const exactIdx = concat.indexOf(orig);
        if (exactIdx !== -1) {
          matchIdx = exactIdx;
          matchLen = orig.length;
        }

        // ── TIER 2: Normalized Unicode / whitespace match ──────────────────
        if (matchIdx === -1 && normOrig.length > 3) {
          const normConcat = normalizeForMatch(concat);
          if (normConcat.length > 0) {
            const normIdx = normConcat.indexOf(normOrig);
            if (normIdx !== -1) {
              matchIdx = 0;
              matchLen = concat.length;
            } else {
              // Check fuzzy similarity score
              const sim = computeSimilarity(normOrig, normConcat);
              if (sim.score > maxSimilarity) maxSimilarity = sim.score;

              // ── TIER 3: Tightened Fuzzy similarity threshold ─────────────
              const wordCount = normOrig.split(' ').filter(w => w.length > 1).length;
              const isMatch = wordCount >= 5
                ? (sim.score >= 0.70 && sim.consecutiveWords >= 4)
                : (sim.score >= 0.85 && sim.consecutiveWords >= 2);

              if (isMatch) {
                matchIdx = 0;
                matchLen = concat.length;
              }
            }
          }
        }

        if (matchIdx !== -1) {
          // Found matching paragraph(s)! Replace while preserving drawings & images
          let replacementDone = false;

          for (let k = i; k <= j; k += 2) {
            const pXml  = parts[k]!;
            const pText = pTexts[k]!;

            let newText: string;
            if (!replacementDone) {
              if (matchIdx > 0 && matchLen < pText.length) {
                newText = pText.substring(0, matchIdx) + repl + pText.substring(matchIdx + matchLen);
              } else {
                newText = repl;
              }
              replacementDone = true;
            } else {
              newText = '';
            }

            // Rebuild paragraph XML by replacing runs while sustaining drawings & images
            const firstRunMatch = pXml.match(/<w:r[^>]*>([\s\S]*?)<\/w:r>/);
            const rPrMatch      = firstRunMatch?.[1]?.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/) ?? null;
            const rPrXml        = rPrMatch?.[1] != null ? `<w:rPr>${rPrMatch[1]}</w:rPr>` : '';

            const firstRunOpenMatch = pXml.match(/<w:r([^>]*)>/);
            const runAttrs          = firstRunOpenMatch ? firstRunOpenMatch[1] : '';

            const escapedText   = escapeXml(newText);
            const needsPreserve = newText.startsWith(' ') || newText.endsWith(' ') || newText.includes('  ');
            const spaceAttr     = needsPreserve ? ' xml:space="preserve"' : '';
            const newRun        = newText.length > 0
              ? `<w:r${runAttrs}>${rPrXml}<w:t${spaceAttr}>${escapedText}</w:t></w:r>`
              : '';

            let runsReplaced = false;
            const newPXml = pXml.replace(/<w:r[\s>][\s\S]*?<\/w:r>/g, (runXml) => {
              // Ensure images and drawing elements inside runs are sustained properly!
              if (/<(w:drawing|w:pict|w:object|v:imagedata|a:blip)/.test(runXml)) {
                return runXml.replace(/<w:t[^>]*>[^<]*<\/w:t>/g, '<w:t></w:t>');
              }
              if (!runsReplaced) { runsReplaced = true; return newRun; }
              return '';
            });

            parts[k]  = runsReplaced ? newPXml : pXml;
            pTexts[k] = newText;
          }

          found = true;
        }

        if ((j - i) / 2 >= 3) break; // Don't span more than 3 paragraphs
        j += 2;
      }
    }

    if (found) {
      report.applied.push(label);
    } else {
      const reason = maxSimilarity >= 0.35
        ? `Similarity below threshold (max similarity score: ${(maxSimilarity * 100).toFixed(0)}%)`
        : 'No matching paragraph';
      report.skipped.push({ label, reason });
    }
  }

  return { xml: parts.join(''), report };
}

function applyFixesToDocx(
  docxBuffer: Buffer,
  fixes: TextFix[],
): { buffer: Buffer; report: FixReport } {
  const zip = new AdmZip(docxBuffer);

  // ── Process word/document.xml (main body) ───────────────────────────────
  const docEntry = zip.getEntry('word/document.xml');
  if (!docEntry) throw new Error('Invalid DOCX: missing word/document.xml');
  const docXml = zip.readAsText(docEntry);

  const { xml: newDocXml, report } = applyTextFixesToXml(docXml, fixes);
  zip.updateFile(docEntry, Buffer.from(newDocXml, 'utf-8'));

  // ── Process headers & footers (resume text may live there too) ──────────
  if (report.skipped.length > 0) {
    const skippedLabels = new Set(report.skipped.map(s => s.label));
    const remainingFixes = fixes.filter(f => {
      const label = f.original_text.trim();
      const shortLabel = label.length > 60 ? label.substring(0, 57) + '...' : label;
      return skippedLabels.has(shortLabel);
    });

    if (remainingFixes.length > 0) {
      for (const entry of zip.getEntries()) {
        const name = entry.entryName;
        if (
          (name.startsWith('word/header') || name.startsWith('word/footer')) &&
          name.endsWith('.xml')
        ) {
          const headerXml = zip.readAsText(entry);
          const { xml: newHeaderXml, report: hfReport } = applyTextFixesToXml(headerXml, remainingFixes);
          if (hfReport.applied.length > 0) {
            zip.updateFile(entry, Buffer.from(newHeaderXml, 'utf-8'));
            for (const item of hfReport.applied) {
              report.applied.push(item);
              report.skipped = report.skipped.filter(s => s.label !== item);
            }
          }
        }
      }
    }
  }

  // Log structured report
  logger.info(
    { applied: report.applied.length, skipped: report.skipped.length },
    `XML Surgery Complete -> Applied: ${report.applied.length}, Skipped: ${report.skipped.length}`,
  );
  for (const item of report.applied) {
    logger.debug({ label: item }, 'Successful XML text replacement');
  }
  for (const item of report.skipped) {
    logger.warn({ label: item.label, reason: item.reason }, 'Skipped XML text replacement');
  }

  return { buffer: zip.toBuffer(), report };
}


// ── Download Resume Route ─────────────────────────────────────────────────────

function applyFixesToParsedJson(
  parsed: Record<string, unknown>,
  fixes: Array<{ original_text: string; fixed_text: string }>
): Record<string, unknown> {
  const replaceInText = (text: string): string => {
    let result = text;
    for (const fix of fixes) {
      const orig = fix.original_text.trim();
      const repl = fix.fixed_text.trim();
      if (!orig || !repl || orig === repl) continue;
      if (result.includes(orig)) {
        result = result.replaceAll(orig, repl);
      } else {
        const words = orig.split(/\s+/).filter(Boolean);
        if (words.length > 0) {
          try {
            const regexStr = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
            result = result.replace(new RegExp(regexStr, 'g'), repl);
          } catch {}
        }
      }
    }
    return result;
  };

  const walk = (val: unknown): unknown => {
    if (typeof val === 'string') {
      return replaceInText(val);
    }
    if (Array.isArray(val)) {
      return val.map(walk);
    }
    if (val !== null && typeof val === 'object') {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        obj[k] = walk(v);
      }
      return obj;
    }
    return val;
  };

  return walk(parsed) as Record<string, unknown>;
}

const DownloadResumeBodySchema = z.object({
  fixes: z.array(z.object({
    original_text: z.string(),
    fixed_text:    z.string(),
  })),
  format: z.enum(['docx', 'pdf']).optional(),  // if omitted, match input format
});


resumesRouter.post('/:id/download-resume', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  const bodyParsed = DownloadResumeBodySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_BODY', message: bodyParsed.error.flatten() } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: resume3, error: fetchErr3 } = await supabase
    .from('resumes')
    .select('id, file_name, storage_path, parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (fetchErr3 || !resume3 || !resume3['parsed_json']) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found or not yet parsed.' } });
    return;
  }

  const fileName = String(resume3.file_name ?? '').toLowerCase();
  const isDocx   = fileName.endsWith('.docx');
  const format   = bodyParsed.data.format ?? (fileName.endsWith('.pdf') ? 'pdf' : 'docx');
  const baseName = String(resume3['file_name'] ?? 'resume').replace(/\.[^.]+$/, '');
  const fixes    = bodyParsed.data.fixes;

  try {
    // ── PATH A: Original upload is DOCX ──
    if (isDocx && resume3.storage_path) {
      logger.info({ resumeId, format }, 'Resume download -> Input type: DOCX');

      const downloadUrl = `${config.supabaseUrl}/storage/v1/object/authenticated/resumes/${resume3.storage_path}`;
      const response = await axios.get(downloadUrl, {
        headers: {
          Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
          apikey: config.supabaseServiceRoleKey,
        },
        responseType: 'arraybuffer',
        timeout: 20000,
      });

      const origDocxBuffer = Buffer.from(response.data);
      const { buffer: editedDocx, report } = applyFixesToDocx(origDocxBuffer, fixes);

      logger.info({
        resumeId,
        inputType: 'DOCX',
        conversion: 'N/A',
        fixesApplied: report.applied.length,
        fixesSkipped: report.skipped.length,
      }, 'Resume download report (DOCX Input)');

      if (format !== 'pdf') {
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${baseName}-fixed.docx`)}"`);
        res.setHeader('Content-Length', editedDocx.length);
        res.send(editedDocx);
        return;
      }

      // Convert edited DOCX to requested PDF format via LibreOffice
      try {
        const pdfBuffer = await convertDocxToPdf(editedDocx);
        logger.info({ resumeId }, 'Resume download -> PDF export: success');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${baseName}-fixed.pdf`)}"`);
        res.setHeader('Content-Length', pdfBuffer.length);
        res.send(pdfBuffer);
        return;
      } catch (pdfErr) {
        const reason = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
        logger.error({ resumeId, reason }, 'Conversion failed -> Reason: DOCX to PDF export failed');
        res.status(500).json({
          success: false,
          error: {
            code: 'CONVERSION_FAILED',
            message: `Document conversion to PDF failed: ${reason}. (Never sending untouched original)`,
          },
        });
        return;
      }
    }

    // ── PATH B: Original upload is PDF ──
    // Uses direct PyMuPDF text replacement to preserve 100% of the original layout.
    // No DOCX conversion needed — text is replaced in-place within the PDF.
    if (fileName.endsWith('.pdf') && resume3.storage_path) {
      logger.info({ resumeId, format }, 'Resume download -> Input type: PDF (direct replacement)');

      const downloadUrl = `${config.supabaseUrl}/storage/v1/object/authenticated/resumes/${resume3.storage_path}`;
      const response = await axios.get(downloadUrl, {
        headers: {
          Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
          apikey: config.supabaseServiceRoleKey,
        },
        responseType: 'arraybuffer',
        timeout: 20000,
      });

      const origPdfBuffer = Buffer.from(response.data);

      try {
        const { buffer: fixedPdf, report } = await applyFixesToPdf(origPdfBuffer, fixes);

        logger.info({
          resumeId,
          inputType: 'PDF',
          method: 'PyMuPDF-direct',
          fixesApplied: report.applied,
          fixesSkipped: report.skipped,
        }, 'Resume download report (PDF Input — direct replacement)');

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${baseName}-fixed.pdf`)}"`);
        res.setHeader('Content-Length', fixedPdf.length);
        res.send(fixedPdf);
        return;
      } catch (pdfErr) {
        const reason = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
        logger.error({ resumeId, reason }, 'Direct PDF text replacement failed');
        res.status(500).json({
          success: false,
          error: {
            code: 'CONVERSION_FAILED',
            message: `PDF text replacement failed: ${reason}. Untouched original resume will not be returned without AI fixes.`,
          },
        });
        return;
      }
    }

    // ── PATH C: Fallback — build document from parsed_json (if no storage_path exists) ──
    logger.info({ resumeId, format }, 'Resume download: building DOCX from parsed_json with fixes applied (no storage path)');

    const patchedJson = applyFixesToParsedJson(
      resume3['parsed_json'] as Record<string, unknown>,
      fixes,
    );

    const docxBuffer = await buildResumeDocx(patchedJson);
    logger.info({ resumeId, size: docxBuffer.length }, 'DOCX built from parsed_json fallback');

    if (format !== 'pdf') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${baseName}-fixed.docx`)}"`);
      res.setHeader('Content-Length', docxBuffer.length);
      res.send(docxBuffer);
      return;
    }

    try {
      const pdfBuffer = await convertDocxToPdf(docxBuffer);
      logger.info({ resumeId }, 'Resume download fallback -> PDF export: success');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(`${baseName}-fixed.pdf`)}"`);
      res.setHeader('Content-Length', pdfBuffer.length);
      res.send(pdfBuffer);
    } catch (pdfErr) {
      const reason = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
      logger.error({ resumeId, reason }, 'Conversion failed -> Reason: PDF export from parsed_json failed');
      res.status(500).json({
        success: false,
        error: {
          code: 'CONVERSION_FAILED',
          message: `Document conversion to PDF failed: ${reason}`,
        },
      });
    }
  } catch (err) {
    logger.error({ err, resumeId }, 'Document generation failed');
    res.status(500).json({
      success: false,
      error: {
        code: 'GEN_ERROR',
        message: err instanceof Error ? err.message : 'Failed to generate updated document.',
      },
    });
  }
});



// ══════════════════════════════════════════════════════════════════════════════
// Shared pipeline function (used by /process and /set-active)
// ══════════════════════════════════════════════════════════════════════════════
async function processResumePipeline(
  resumeId: string,
  userId: string,
  storagePath: string,
): Promise<void> {
  const supabase = getSupabaseAdmin();

  const updateStatus = async (
    status: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> => {
    const { error } = await supabase
      .from('resumes')
      .update({ status, ...extra })
      .eq('id', resumeId);
    if (error) {
      logger.error({ error, status, resumeId }, 'Failed to update resume status');
    }
  };

  try {
    await updateStatus('parsing');
    const parsed = await callParserService(storagePath, userId, resumeId);
    logger.info({ resumeId }, 'Stage 1 complete: parsed');

    await updateStatus('embedding', { parsed_json: parsed });
    const textToEmbed = [
      parsed.full_name,
      parsed.summary ?? '',
      parsed.skills.join(', '),
      ...parsed.experience.map(e => `${e.title} at ${e.company}: ${e.bullets.join('. ')}`),
    ].join('\n');

    const embeddingValues = await embedTextWithML(textToEmbed, 768);
    logger.info({ resumeId, dim: embeddingValues.length }, 'Stage 2 complete: embedding generated');

    const pgvectorLiteral = `[${embeddingValues.join(',')}]`;

    const { error: embeddingUpdateError } = await supabase
      .from('resumes')
      .update({ status: 'ready', embedding: pgvectorLiteral })
      .eq('id', resumeId);

    if (embeddingUpdateError) {
      throw new Error(`Failed to save embedding to DB: ${embeddingUpdateError.message}`);
    }

    logger.info({ resumeId }, 'Stage 3 complete: embedding saved');

    // Fire match RPC without awaiting so status = 'ready' is visible immediately
    void supabase.rpc('match_jobs_for_resume', {
      p_resume_id: resumeId,
      p_match_limit: 20,
    }).then(({ error: matchError }) => {
      if (matchError) {
        logger.error({ matchError, resumeId }, 'Job matching RPC failed');
      } else {
        logger.info({ resumeId }, 'Resume pipeline complete: parsed → embedded → matched');
      }
    });
  } catch (err) {
    logger.error({ err, resumeId }, 'Resume pipeline failed');
    await updateStatus('error', {
      error_message: err instanceof Error ? err.message : 'Unknown pipeline error',
    });
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// NEW: POST /api/v1/resumes/parse  — Direct file parse via ML Service
// ══════════════════════════════════════════════════════════════════════════════
resumesRouter.post(
  '/parse',
  requireAuth,
  upload.single('file'),
  async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_FILE', message: 'A PDF or DOCX file is required.' },
      });
      return;
    }
    try {
      const parsed = await parseResumeBufferWithML(file.buffer, file.originalname, file.mimetype);
      res.json({ success: true, data: { parsed } });
    } catch (err) {
      if (err instanceof MlServiceError) {
        res.status(err.statusCode).json({
          success: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }
      res.status(500).json({
        success: false,
        error: { code: 'PARSE_ERROR', message: 'Failed to parse resume file.' },
      });
    }
  },
);

// ══════════════════════════════════════════════════════════════════════════════
// NEW: POST /api/v1/resumes/analyze  — Trained ML Resume-Job Compatibility Engine
// ══════════════════════════════════════════════════════════════════════════════
const AnalyzeResumeSchema = z.object({
  resumeId: z.string().uuid().optional(),
  resumeText: z.string().min(30).optional(),
  jobId: z.string().uuid().optional(),
  jobTitle: z.string().max(200).optional(),
  jobDescription: z.string().min(20).max(20000),
});

resumesRouter.post(
  '/analyze',
  requireAuth,
  upload.single('file'),
  async (req: Request, res: Response) => {
    const bodyRaw = req.body as Record<string, unknown>;
    const bodyParsed = AnalyzeResumeSchema.safeParse({
      resumeId: bodyRaw['resumeId'] || undefined,
      resumeText: bodyRaw['resumeText'] || undefined,
      jobId: bodyRaw['jobId'] || undefined,
      jobTitle: bodyRaw['jobTitle'] || undefined,
      jobDescription: bodyRaw['jobDescription'],
    });

    if (!bodyParsed.success) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_BODY', message: 'Provide a valid jobDescription (min 20 chars) and resume source.', details: bodyParsed.error.flatten() },
      });
      return;
    }

    const { resumeId, resumeText, jobId, jobTitle, jobDescription } = bodyParsed.data;
    const uploadedFile = req.file;

    let resolvedResumeId = resumeId ?? '';
    let parsedResumeJson: Record<string, unknown> | undefined;
    let resolvedResumeText = resumeText;

    try {
      if (uploadedFile) {
        parsedResumeJson = await parseResumeBufferWithML(
          uploadedFile.buffer,
          uploadedFile.originalname,
          uploadedFile.mimetype,
        );
      } else if (resumeId) {
        if (isLocalMode()) {
          const db = readLocalDb();
          const row = db.resumes.find(r => r.id === resumeId && r.user_id === req.userId);
          if (!row) {
            res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found' } });
            return;
          }
          if (!row.parsed_json) {
            res.status(400).json({ success: false, error: { code: 'NOT_READY', message: 'Resume has not finished parsing.' } });
            return;
          }
          parsedResumeJson = row.parsed_json;
        } else {
          const supabase = getSupabaseAdmin();
          const { data: row } = await supabase
            .from('resumes')
            .select('id, parsed_json')
            .eq('id', resumeId)
            .eq('user_id', req.userId)
            .maybeSingle();
          if (!row) {
            res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found' } });
            return;
          }
          if (!row['parsed_json']) {
            res.status(400).json({ success: false, error: { code: 'NOT_READY', message: 'Resume has not finished parsing.' } });
            return;
          }
          parsedResumeJson = row['parsed_json'] as Record<string, unknown>;
        }
      } else if (!resolvedResumeText) {
        res.status(400).json({
          success: false,
          error: { code: 'MISSING_RESUME', message: 'Provide resumeId, resumeText, or an uploaded file.' },
        });
        return;
      }

      const mlResult = await analyzeResumeWithML({
        parsed_resume: parsedResumeJson,
        resume_text: resolvedResumeText,
        job_title: jobTitle ?? 'Target Role',
        job_description: jobDescription,
      });

      const modelInfo = (mlResult['model_info'] as Record<string, unknown> | undefined) ?? {};
      const modelVersion = String(modelInfo['model_version'] ?? 'unknown');
      const analysisId = uuidv4();
      const now = new Date().toISOString();

      const recordToSave: LocalAnalysisRecord = {
        id: analysisId,
        user_id: req.userId,
        resume_id: resolvedResumeId || uuidv4(),
        job_id: jobId ?? null,
        job_title: jobTitle ?? 'Target Role',
        job_description: jobDescription.slice(0, 10000),
        overall_score: Number(mlResult['overall_job_match'] ?? 0),
        ats_score: Number(mlResult['ats_compatibility'] ?? 0),
        skill_match_score: Number(mlResult['skill_match'] ?? 0),
        experience_match_score: Number(mlResult['experience_match'] ?? 0),
        project_relevance_score: Number(mlResult['project_relevance'] ?? 0),
        education_match_score: Number(mlResult['education_match'] ?? 0),
        semantic_similarity: Number(mlResult['semantic_similarity'] ?? 0),
        matching_skills: (mlResult['matching_skills'] as string[]) ?? [],
        missing_skills: (mlResult['missing_skills'] as string[]) ?? [],
        partial_skills: (mlResult['partial_skills'] as string[]) ?? [],
        feature_vector: (mlResult['feature_vector'] as Record<string, unknown>) ?? {},
        explanation: {
          feature_contributions: mlResult['feature_contributions'] ?? [],
          preferred_matching_skills: mlResult['preferred_matching_skills'] ?? [],
          preferred_missing_skills: mlResult['preferred_missing_skills'] ?? [],
          job_requirements: mlResult['job_requirements'] ?? {},
          parsed_resume: mlResult['parsed_resume'] ?? {},
          model_info: modelInfo,
          disclaimer: mlResult['disclaimer'],
        },
        ats_details: (mlResult['ats_report'] as Record<string, unknown>) ?? {},
        recommendations: (mlResult['recommendations'] as string[]) ?? [],
        model_version: modelVersion,
        created_at: now,
      };

      // Persist when linked to a stored resume
      if (isLocalMode()) {
        if (resolvedResumeId) {
          const db = readLocalDb();
          db.analyses.unshift(recordToSave);
          writeLocalDb(db);
        }
      } else if (resolvedResumeId) {
        const supabase = getSupabaseAdmin();
        const { error: insertErr } = await supabase.from('resume_analyses').insert({
          id: analysisId,
          user_id: req.userId,
          resume_id: resolvedResumeId,
          job_id: jobId ?? null,
          job_title: recordToSave.job_title,
          job_description: recordToSave.job_description,
          overall_score: recordToSave.overall_score,
          ats_score: recordToSave.ats_score,
          skill_match_score: recordToSave.skill_match_score,
          experience_match_score: recordToSave.experience_match_score,
          project_relevance_score: recordToSave.project_relevance_score,
          education_match_score: recordToSave.education_match_score,
          semantic_similarity: recordToSave.semantic_similarity,
          matching_skills: recordToSave.matching_skills,
          missing_skills: recordToSave.missing_skills,
          partial_skills: recordToSave.partial_skills,
          feature_vector: recordToSave.feature_vector,
          explanation: recordToSave.explanation,
          ats_details: recordToSave.ats_details,
          recommendations: recordToSave.recommendations,
          model_version: recordToSave.model_version,
        });
        if (insertErr) {
          logger.warn({ insertErr, analysisId }, 'Failed to persist resume_analyses row (non-fatal)');
        }
      }

      res.json({
        success: true,
        data: {
          analysisId,
          ...mlResult,
        },
      });
    } catch (err) {
      if (err instanceof MlServiceError) {
        res.status(err.statusCode).json({
          success: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }
      logger.error({ err }, 'Resume ML analysis failed');
      res.status(503).json({
        success: false,
        error: { code: 'ML_SERVICE_UNAVAILABLE', message: 'ML analysis service failed or unavailable.' },
      });
    }
  },
);

// ══════════════════════════════════════════════════════════════════════════════
// NEW: GET /api/v1/resumes/:id/file — Preview / download uploaded resume
// ══════════════════════════════════════════════════════════════════════════════
resumesRouter.get('/:id/file', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    const row = db.resumes.find(r => r.id === resumeId && r.user_id === req.userId);
    if (!row) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } }); return; }
    const buf = readLocalUpload(row.storage_path);
    if (!buf) { res.status(404).json({ success: false, error: { code: 'FILE_MISSING' } }); return; }
    const isDocx = row.file_name.toLowerCase().endsWith('.docx');
    res.setHeader(
      'Content-Type',
      isDocx
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf',
    );
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(row.file_name)}"`);
    res.send(buf);
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: row } = await supabase
    .from('resumes')
    .select('storage_path')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .maybeSingle();

  if (!row) { res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } }); return; }
  const { data: signed } = await supabase.storage
    .from('resumes')
    .createSignedUrl(row['storage_path'] as string, 120);
  if (!signed?.signedUrl) {
    res.status(404).json({ success: false, error: { code: 'FILE_MISSING' } });
    return;
  }
  res.redirect(signed.signedUrl);
});
