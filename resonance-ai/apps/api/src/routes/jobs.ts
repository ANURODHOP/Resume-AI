import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { isLocalMode, readLocalDb, writeLocalDb } from '../lib/localStore.js';
import { logger } from '../lib/logger.js';
import { matchJobsWithML, MlServiceError } from '../services/mlClient.js';
import { syncPublicJobs } from '../services/publicJobSync.js';

export const jobsRouter: Router = Router();

// ─── GET /api/v1/jobs ─────────────────────────────────────────────────────────
// Browse, search, and filter active jobs across location, experience level, skills, and source.
jobsRouter.get('/', requireAuth, async (req: Request, res: Response) => {
  const q = String(req.query['q'] ?? '').trim().toLowerCase();
  const location = String(req.query['location'] ?? '').trim().toLowerCase();
  const locationType = String(req.query['locationType'] ?? '').trim().toLowerCase();
  const experienceLevel = String(req.query['experienceLevel'] ?? '').trim().toLowerCase();
  const skill = String(req.query['skill'] ?? '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query['limit'] ?? 40) || 40, 1), 100);
  const offset = Math.max(Number(req.query['offset'] ?? 0) || 0, 0);

  if (isLocalMode()) {
    let db = readLocalDb();
    if (db.jobs.length === 0) {
      await syncPublicJobs(25);
      db = readLocalDb();
    }

    let filtered = db.jobs.filter(j => j.is_active);
    if (q) {
      filtered = filtered.filter(
        j =>
          j.title.toLowerCase().includes(q) ||
          j.company.toLowerCase().includes(q) ||
          j.description.toLowerCase().includes(q),
      );
    }
    if (location) {
      filtered = filtered.filter(
        j => j.location.toLowerCase().includes(location) || j.country.toLowerCase().includes(location),
      );
    }
    if (locationType && ['remote', 'onsite', 'hybrid'].includes(locationType)) {
      filtered = filtered.filter(j => j.location_type === locationType);
    }
    if (experienceLevel) {
      filtered = filtered.filter(j => (j.experience_level ?? '').toLowerCase() === experienceLevel);
    }
    if (skill) {
      filtered = filtered.filter(
        j =>
          j.skills_required.some(s => s.toLowerCase().includes(skill)) ||
          j.description.toLowerCase().includes(skill),
      );
    }

    const total = filtered.length;
    const paged = filtered.slice(offset, offset + limit);
    const savedJobIds = db.saved_jobs
      .filter(s => s.user_id === req.userId)
      .map(s => s.job_id);
    const sources = Array.from(new Set(db.jobs.map(j => j.source)));
    const lastUpdated = db.jobs[0]?.fetched_at ?? null;

    res.json({
      success: true,
      data: {
        jobs: paged,
        total,
        savedJobIds,
        sources,
        lastUpdated,
      },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  let query = supabase
    .from('jobs')
    .select(
      'id, external_id, source, title, company, description, location, location_type, country, visa_sponsorship, salary_min, salary_max, salary_currency, apply_url, skills_required, experience_level, experience_years_min, is_active, fetched_at, created_at',
      { count: 'exact' },
    )
    .eq('is_active', true)
    .order('fetched_at', { ascending: false });

  if (q) {
    query = query.or(`title.ilike.%${q}%,company.ilike.%${q}%,description.ilike.%${q}%`);
  }
  if (location) {
    query = query.or(`location.ilike.%${location}%,country.ilike.%${location}%`);
  }
  if (locationType && ['remote', 'onsite', 'hybrid'].includes(locationType)) {
    query = query.eq('location_type', locationType);
  }
  if (experienceLevel) {
    query = query.eq('experience_level', experienceLevel);
  }

  const { data: rows, count, error } = await query.range(offset, offset + limit - 1);
  if (error) {
    logger.error({ error }, 'Failed to fetch jobs');
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message: 'Failed to load jobs' } });
    return;
  }

  let jobsList = rows ?? [];
  if (jobsList.length === 0 && offset === 0 && !q && !location && !locationType) {
    await syncPublicJobs(25);
    const refreshed = await supabase
      .from('jobs')
      .select(
        'id, external_id, source, title, company, description, location, location_type, country, visa_sponsorship, salary_min, salary_max, salary_currency, apply_url, skills_required, experience_level, experience_years_min, is_active, fetched_at, created_at',
        { count: 'exact' },
      )
      .eq('is_active', true)
      .order('fetched_at', { ascending: false })
      .range(0, limit - 1);
    jobsList = refreshed.data ?? [];
  }

  if (skill) {
    jobsList = jobsList.filter((j: Record<string, unknown>) => {
      const skillsArr = Array.isArray(j['skills_required']) ? (j['skills_required'] as string[]) : [];
      const desc = String(j['description'] ?? '').toLowerCase();
      return skillsArr.some(s => s.toLowerCase().includes(skill)) || desc.includes(skill);
    });
  }

  const { data: savedRows } = await supabase
    .from('saved_jobs')
    .select('job_id')
    .eq('user_id', req.userId);

  const savedJobIds = (savedRows ?? []).map((r: Record<string, unknown>) => String(r['job_id']));
  const sources = Array.from(new Set(jobsList.map((j: Record<string, unknown>) => String(j['source'] ?? 'unknown'))));
  const lastUpdated = (jobsList[0] as Record<string, unknown> | undefined)?.['fetched_at'] ?? null;

  res.json({
    success: true,
    data: {
      jobs: jobsList,
      total: count ?? jobsList.length,
      savedJobIds,
      sources,
      lastUpdated,
    },
  });
});

// ─── POST /api/v1/jobs/sync ───────────────────────────────────────────────────
jobsRouter.post('/sync', requireAuth, async (_req: Request, res: Response) => {
  const result = await syncPublicJobs(25);
  res.json({ success: true, data: result });
});

// ─── GET /api/v1/jobs/saved/list ──────────────────────────────────────────────
jobsRouter.get('/saved/list', requireAuth, async (req: Request, res: Response) => {
  if (isLocalMode()) {
    const db = readLocalDb();
    const savedIds = new Set(db.saved_jobs.filter(s => s.user_id === req.userId).map(s => s.job_id));
    const jobs = db.jobs.filter(j => savedIds.has(j.id));
    res.json({ success: true, data: { jobs } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('saved_jobs')
    .select('job:jobs(*)')
    .eq('user_id', req.userId)
    .order('created_at', { ascending: false });

  if (error) {
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message: 'Failed to load saved jobs' } });
    return;
  }
  const jobs = (data ?? []).map((r: Record<string, unknown>) => r['job']).filter(Boolean);
  res.json({ success: true, data: { jobs } });
});

// ─── POST /api/v1/jobs/:id/save & DELETE /api/v1/jobs/:id/save ────────────────
jobsRouter.post('/:id/save', requireAuth, async (req: Request, res: Response) => {
  const jobId = req.params['id'];
  if (!jobId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    const exists = db.saved_jobs.some(s => s.user_id === req.userId && s.job_id === jobId);
    if (!exists) {
      db.saved_jobs.push({ id: uuidv4(), user_id: req.userId, job_id: jobId, created_at: new Date().toISOString() });
      writeLocalDb(db);
    }
    res.json({ success: true, data: { saved: true, jobId } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('saved_jobs')
    .upsert({ user_id: req.userId, job_id: jobId }, { onConflict: 'user_id,job_id', ignoreDuplicates: true });

  if (error) {
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message: 'Failed to save job' } });
    return;
  }
  res.json({ success: true, data: { saved: true, jobId } });
});

jobsRouter.delete('/:id/save', requireAuth, async (req: Request, res: Response) => {
  const jobId = req.params['id'];
  if (!jobId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    db.saved_jobs = db.saved_jobs.filter(s => !(s.user_id === req.userId && s.job_id === jobId));
    writeLocalDb(db);
    res.json({ success: true, data: { saved: false, jobId } });
    return;
  }

  const supabase = getSupabaseAdmin();
  await supabase.from('saved_jobs').delete().eq('user_id', req.userId).eq('job_id', jobId);
  res.json({ success: true, data: { saved: false, jobId } });
});

// ─── GET /api/v1/jobs/:id ─────────────────────────────────────────────────────
jobsRouter.get('/:id', requireAuth, async (req: Request, res: Response) => {
  const jobId = req.params['id'];
  if (!jobId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    const job = db.jobs.find(j => j.id === jobId);
    if (!job) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Job not found' } });
      return;
    }
    const isSaved = db.saved_jobs.some(s => s.user_id === req.userId && s.job_id === jobId);
    res.json({ success: true, data: { job, isSaved } });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: job, error } = await supabase.from('jobs').select('*').eq('id', jobId).maybeSingle();
  if (error || !job) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Job not found' } });
    return;
  }
  const { data: savedRow } = await supabase
    .from('saved_jobs')
    .select('id')
    .eq('user_id', req.userId)
    .eq('job_id', jobId)
    .maybeSingle();

  res.json({ success: true, data: { job, isSaved: Boolean(savedRow) } });
});

// ─── POST /api/v1/jobs/match ──────────────────────────────────────────────────
// Scores a user's resume against discovered jobs using the trained ML model.
const MatchJobsSchema = z.object({
  resumeId: z.string().uuid(),
  jobIds: z.array(z.string().uuid()).max(50).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

jobsRouter.post('/match', requireAuth, async (req: Request, res: Response) => {
  const parsedBody = MatchJobsSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_BODY', message: 'Invalid request body', details: parsedBody.error.flatten() },
    });
    return;
  }

  const { resumeId, jobIds, limit } = parsedBody.data;

  let parsedResume: Record<string, unknown> | null = null;
  let jobsToScore: Array<{ id: string; title: string; company: string; description: string }> = [];

  if (isLocalMode()) {
    const db = readLocalDb();
    const resume = db.resumes.find(r => r.id === resumeId && r.user_id === req.userId);
    if (!resume || !resume.parsed_json) {
      res.status(404).json({ success: false, error: { code: 'RESUME_NOT_READY', message: 'Resume not found or not yet parsed.' } });
      return;
    }
    parsedResume = resume.parsed_json;
    if (db.jobs.length === 0) {
      await syncPublicJobs(25);
    }
    const freshDb = readLocalDb();
    const pool = jobIds?.length
      ? freshDb.jobs.filter(j => jobIds.includes(j.id))
      : freshDb.jobs.filter(j => j.is_active).slice(0, limit);
    jobsToScore = pool.map(j => ({ id: j.id, title: j.title, company: j.company, description: j.description }));
  } else {
    const supabase = getSupabaseAdmin();
    const { data: resume } = await supabase
      .from('resumes')
      .select('id, parsed_json')
      .eq('id', resumeId)
      .eq('user_id', req.userId)
      .maybeSingle();

    if (!resume || !resume['parsed_json']) {
      res.status(404).json({ success: false, error: { code: 'RESUME_NOT_READY', message: 'Resume not found or not yet parsed.' } });
      return;
    }
    parsedResume = resume['parsed_json'] as Record<string, unknown>;

    let q = supabase
      .from('jobs')
      .select('id, title, company, description')
      .eq('is_active', true);
    if (jobIds?.length) {
      q = q.in('id', jobIds);
    } else {
      q = q.order('fetched_at', { ascending: false }).limit(limit);
    }
    const { data: jobRows } = await q;
    jobsToScore = (jobRows ?? []) as Array<{ id: string; title: string; company: string; description: string }>;
  }

  if (jobsToScore.length === 0) {
    res.json({ success: true, data: { matches: [] } });
    return;
  }

  try {
    const scored = await matchJobsWithML({
      parsed_resume: parsedResume,
      jobs: jobsToScore.map(j => ({
        job_id: j.id,
        title: j.title,
        company: j.company,
        description: j.description,
      })),
    });

    res.json({ success: true, data: { matches: scored } });
  } catch (err) {
    if (err instanceof MlServiceError) {
      res.status(err.statusCode).json({
        success: false,
        error: { code: err.code, message: err.message },
      });
      return;
    }
    logger.error({ err }, 'ML batch job matching failed');
    res.status(503).json({
      success: false,
      error: { code: 'ML_SERVICE_UNAVAILABLE', message: 'ML matching service unavailable' },
    });
  }
});
