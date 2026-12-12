/**
 * routes/resumes.ts
 *
 * All resume-related API endpoints for Resonance AI:
 *   GET    /                    — list all resumes for the user
 *   POST   /upload              — multipart upload & automatic ML parse
 *   DELETE /bulk                — bulk delete with storage purge
 *   PATCH  /:id/set-active      — flip is_primary flag
 *   POST   /:id/parsed-data     — INTERNAL: ML service -> API callback
 *   POST   /process             — trigger async parse pipeline
 *   GET    /:id/matches         — ML-scored job matches for a resume
 *   POST   /:id/auto-recommend  — automatic candidate profile, roles, real jobs & ATS audit
 *   POST   /parse               — direct resume parse
 *   POST   /analyze             — optional custom JD ML analysis
 *   GET    /:id/file            — download/preview uploaded file
 */

import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';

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
  recommendProfileWithML,
} from '../services/mlClient.js';
import { syncPublicJobs } from '../services/publicJobSync.js';
import { v4 as uuidv4 } from 'uuid';
import {
  uploadFileToStorage,
  deleteFileFromStorage,
} from '../services/storageClient.js';
import { config } from '../config.js';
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

        // 3. Try direct ML parse first so Supabase uploads return ready parsed_json immediately
        let initialParsed: Record<string, unknown> | null = null;
        let initialStatus: 'ready' | 'pending' = 'pending';
        try {
          initialParsed = await parseResumeBufferWithML(file.buffer, fileName, file.mimetype);
          if (initialParsed) initialStatus = 'ready';
        } catch (parseErr) {
          logger.warn({ parseErr, fileName }, 'Direct Supabase upload parse fell back to async pipeline');
        }

        // 4. Insert DB record
        const { data: resume, error: insertError } = await supabase
          .from('resumes')
          .insert({
            user_id: req.userId,
            storage_path: storagePath,
            file_name: fileName,
            file_url: publicUrl,
            file_size_bytes: fileSizeBytes,
            status: initialStatus,
            is_primary: shouldBePrimary,
            ...(initialParsed ? { parsed_json: initialParsed } : {}),
          })
          .select('id, file_name, file_url, file_size_bytes, status, is_primary, storage_path, created_at, parsed_json')
          .single();

        if (insertError || !resume) {
          logger.error({ insertError, storagePath }, 'Failed to create resume DB record — cleaning up storage');
          await deleteFileFromStorage(storagePath);
          continue;
        }

        createdResumes.push(resume as Record<string, unknown>);

        if (initialStatus !== 'ready') {
          void triggerProcessResume(
            resume['storage_path'] as string,
            req.userId,
            resume['id'] as string,
            config.apiSelfUrl,
          );
          void supabase
            .from('resumes')
            .update({ status: 'parsing' })
            .eq('id', resume['id'] as string);
        }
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
// NEW: POST /api/v1/resumes/:id/auto-recommend
// Runs automatic ML candidate profiling, role recommendation, real job retrieval,
// trained ML job scoring, and independent ATS audit — with ZERO required JD input.
// ══════════════════════════════════════════════════════════════════════════════
resumesRouter.post('/:id/auto-recommend', requireAuth, async (req: Request, res: Response) => {
  const resumeId = req.params['id'];
  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID', message: 'Resume ID required' } });
    return;
  }

  let parsedResume: Record<string, unknown> | null = null;
  let resumeFileName = 'Uploaded Resume';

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
    parsedResume = row.parsed_json;
    resumeFileName = row.file_name;
  } else {
    const supabase = getSupabaseAdmin();
    const { data: row } = await supabase
      .from('resumes')
      .select('id, file_name, parsed_json, storage_path')
      .eq('id', resumeId)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (!row) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resume not found' } });
      return;
    }
    resumeFileName = String(row['file_name'] ?? 'Uploaded Resume');
    parsedResume = (row['parsed_json'] as Record<string, unknown> | null) ?? null;
    if (!parsedResume && row['storage_path']) {
      // Attempt direct parse fallback if async worker has not completed yet
      try {
        const directParsed = await callParserService(row['storage_path'] as string, req.userId, resumeId);
        if (directParsed && Object.keys(directParsed).length > 0) {
          parsedResume = directParsed;
          await supabase
            .from('resumes')
            .update({ parsed_json: parsedResume, status: 'ready' })
            .eq('id', resumeId);
        }
      } catch (err) {
        logger.warn({ err, resumeId }, 'Direct fallback parse skipped in auto-recommend');
      }
    }
    if (!parsedResume) {
      res.status(400).json({ success: false, error: { code: 'NOT_READY', message: 'Resume parsing is still in progress. Please retry in a moment.' } });
      return;
    }
  }

  try {
    // 1. Run ML candidate profiling, role recommendations, & ATS audit
    const profileRec = await recommendProfileWithML({ parsed_resume: parsedResume });
    const candidateProfile = (profileRec['candidate_profile'] as Record<string, unknown> | undefined) ?? {};
    const searchQueries = Array.isArray(candidateProfile['search_queries'])
      ? (candidateProfile['search_queries'] as string[])
      : [];
    const strongestSkills = Array.isArray(candidateProfile['strongest_skills'])
      ? (candidateProfile['strongest_skills'] as string[]).map(s => s.toLowerCase())
      : [];

    // 2. Retrieve genuine available jobs (sync with profile queries if needed)
    let jobProviderError: string | null = null;
    let jobSources: string[] = [];
    let availableJobsPool: Array<{
      id: string;
      source: string;
      title: string;
      company: string;
      description: string;
      location: string;
      location_type: string;
      country: string;
      salary_min: number | null;
      salary_max: number | null;
      salary_currency: string | null;
      salary_text?: string | null;
      apply_url: string | null;
      skills_required: string[];
      experience_level: string | null;
      experience_years_min: number | null;
      fetched_at: string;
    }> = [];

    const forceSync = String(req.query['refreshJobs'] ?? '') === '1';

    if (isLocalMode()) {
      let db = readLocalDb();
      const queryMatchesCount = db.jobs.filter(j => {
        if (!j.is_active) return false;
        const hay = `${j.title} ${(j.skills_required ?? []).join(' ')}`.toLowerCase();
        return searchQueries.some(q => hay.includes(q.toLowerCase()));
      }).length;

      if (db.jobs.length === 0 || queryMatchesCount < 6 || forceSync) {
        try {
          const syncRes = await syncPublicJobs(20, searchQueries);
          if (syncRes.providerError && db.jobs.length === 0) {
            jobProviderError = syncRes.providerError;
          } else if (syncRes.providerError && syncRes.sources.length === 0) {
            jobProviderError = syncRes.providerError;
          }
          db = readLocalDb();
        } catch (syncErr) {
          jobProviderError = syncErr instanceof Error ? syncErr.message : 'Job provider unavailable';
        }
      }
      jobSources = Array.from(new Set(db.jobs.map(j => j.source)));
      availableJobsPool = db.jobs.filter(j => j.is_active);
    } else {
      const supabase = getSupabaseAdmin();
      const { data: initialRows } = await supabase
        .from('jobs')
        .select('id, source, title, company, description, location, location_type, country, salary_min, salary_max, salary_currency, apply_url, skills_required, experience_level, experience_years_min, fetched_at')
        .eq('is_active', true)
        .order('fetched_at', { ascending: false })
        .limit(80);

      let rows = initialRows ?? [];
      if (rows.length === 0 || forceSync) {
        try {
          const syncRes = await syncPublicJobs(20, searchQueries);
          if (syncRes.providerError && rows.length === 0) {
            jobProviderError = syncRes.providerError;
          }
          const { data: refreshed } = await supabase
            .from('jobs')
            .select('id, source, title, company, description, location, location_type, country, salary_min, salary_max, salary_currency, apply_url, skills_required, experience_level, experience_years_min, fetched_at')
            .eq('is_active', true)
            .order('fetched_at', { ascending: false })
            .limit(80);
          rows = refreshed ?? rows;
        } catch (syncErr) {
          jobProviderError = syncErr instanceof Error ? syncErr.message : 'Job provider unavailable';
        }
      }
      jobSources = Array.from(new Set(rows.map(r => String(r['source'] ?? 'public'))));
      availableJobsPool = rows as unknown as typeof availableJobsPool;
    }

    // Prioritize relevant candidate jobs before batch ML scoring (up to 25 jobs)
    const rankedCandidates = [...availableJobsPool].sort((a, b) => {
      const aHay = `${a.title} ${a.description.slice(0, 600)} ${(a.skills_required ?? []).join(' ')}`.toLowerCase();
      const bHay = `${b.title} ${b.description.slice(0, 600)} ${(b.skills_required ?? []).join(' ')}`.toLowerCase();
      const scoreText = (hay: string): number => {
        let s = 0;
        for (const q of searchQueries) {
          if (hay.includes(q.toLowerCase())) s += 3;
        }
        for (const sk of strongestSkills.slice(0, 8)) {
          if (hay.includes(sk)) s += 1;
        }
        return s;
      };
      return scoreText(bHay) - scoreText(aHay);
    }).slice(0, 25);

    let matchedJobs: Array<Record<string, unknown>> = [];
    if (rankedCandidates.length > 0) {
      try {
        const mlScored = await matchJobsWithML({
          parsed_resume: parsedResume,
          jobs: rankedCandidates.map(j => ({
            job_id: j.id,
            title: j.title,
            company: j.company,
            description: j.description,
          })),
        });
        const jobById = new Map(rankedCandidates.map(j => [j.id, j]));
        matchedJobs = mlScored.map((scoreRow) => {
          const job = jobById.get(String(scoreRow['job_id']));
          return {
            ...(job ?? {}),
            ml_score: scoreRow,
          };
        });
      } catch (matchErr) {
        logger.warn({ matchErr }, 'ML job scoring unavailable during auto-recommend');
        matchedJobs = rankedCandidates.map(j => ({ ...j, ml_score: null }));
      }
    }

    // 3. Persist automatic profile analysis snapshot in Analysis History
    const resumeAnalysis = (profileRec['resume_analysis'] as Record<string, unknown> | undefined) ?? {};
    const recommendedRoles = Array.isArray(profileRec['recommended_roles'])
      ? (profileRec['recommended_roles'] as Array<Record<string, unknown>>)
      : [];
    const modelInfo = (resumeAnalysis['model_info'] as Record<string, unknown> | undefined) ?? {};
    const modelVersion = String(modelInfo['model_version'] ?? 'unknown');
    const analysisId = uuidv4();
    const now = new Date().toISOString();
    const topRoleTitle = String(recommendedRoles[0]?.['role_title'] ?? resumeAnalysis['job_requirements'] ?? 'Auto Career Profile');
    const analysisTitle = `Auto Profile: ${String(recommendedRoles[0]?.['role_title'] ?? 'Career Assessment')}`;

    const recordToSave: LocalAnalysisRecord = {
      id: analysisId,
      user_id: req.userId,
      resume_id: resumeId,
      job_id: null,
      job_title: analysisTitle,
      job_description: String(candidateProfile['capability_summary'] ?? `Automatic ML profile assessment for ${topRoleTitle}`),
      overall_score: Number(resumeAnalysis['overall_job_match'] ?? 0),
      ats_score: Number(resumeAnalysis['ats_compatibility'] ?? 0),
      skill_match_score: Number(resumeAnalysis['skill_match'] ?? 0),
      experience_match_score: Number(resumeAnalysis['experience_match'] ?? 0),
      project_relevance_score: Number(resumeAnalysis['project_relevance'] ?? 0),
      education_match_score: Number(resumeAnalysis['education_match'] ?? 0),
      semantic_similarity: Number(resumeAnalysis['semantic_similarity'] ?? 0),
      matching_skills: (resumeAnalysis['matching_skills'] as string[]) ?? [],
      missing_skills: (resumeAnalysis['missing_skills'] as string[]) ?? [],
      partial_skills: (resumeAnalysis['partial_skills'] as string[]) ?? [],
      feature_vector: (resumeAnalysis['feature_vector'] as Record<string, unknown>) ?? {},
      explanation: {
        analysis_mode: 'automatic_profile',
        candidate_profile: candidateProfile,
        recommended_roles: recommendedRoles,
        matched_jobs_preview: matchedJobs.slice(0, 8),
        feature_contributions: resumeAnalysis['feature_contributions'] ?? [],
        preferred_matching_skills: resumeAnalysis['preferred_matching_skills'] ?? [],
        preferred_missing_skills: resumeAnalysis['preferred_missing_skills'] ?? [],
        job_requirements: resumeAnalysis['job_requirements'] ?? {},
        parsed_resume: profileRec['parsed_resume'] ?? parsedResume,
        model_info: modelInfo,
        disclaimer: resumeAnalysis['disclaimer'],
      },
      ats_details: (resumeAnalysis['ats_report'] as Record<string, unknown>) ?? {},
      recommendations: (resumeAnalysis['recommendations'] as string[]) ?? [],
      model_version: modelVersion,
      created_at: now,
    };

    if (isLocalMode()) {
      const db = readLocalDb();
      db.analyses.unshift(recordToSave);
      writeLocalDb(db);
    } else {
      const supabase = getSupabaseAdmin();
      const { error: insertErr } = await supabase.from('resume_analyses').insert({
        id: analysisId,
        user_id: req.userId,
        resume_id: resumeId,
        job_id: null,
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
        logger.warn({ insertErr, analysisId }, 'Failed to persist auto-profile analysis in Supabase (non-fatal)');
      }
    }

    res.json({
      success: true,
      data: {
        analysisId,
        resumeId,
        resumeFileName,
        candidate_profile: candidateProfile,
        recommended_roles: recommendedRoles,
        available_jobs: matchedJobs,
        resume_analysis: resumeAnalysis,
        parsed_resume: profileRec['parsed_resume'] ?? parsedResume,
        job_provider: {
          available: !jobProviderError || matchedJobs.length > 0,
          error: jobProviderError,
          sources: jobSources,
          total_scored: matchedJobs.length,
        },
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
    logger.error({ err, resumeId }, 'Auto-recommend pipeline failed');
    res.status(503).json({
      success: false,
      error: { code: 'ML_SERVICE_UNAVAILABLE', message: 'ML recommendation service unavailable.' },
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
