import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import { isLocalMode, readLocalDb, writeLocalDb } from '../lib/localStore.js';
import { getMlModelInfo, MlServiceError } from '../services/mlClient.js';

export const analysisRouter: Router = Router();

// ─── GET /api/v1/analysis/model/info ──────────────────────────────────────────
analysisRouter.get('/model/info', requireAuth, async (_req: Request, res: Response) => {
  try {
    const info = await getMlModelInfo();
    res.json({ success: true, data: info });
  } catch (err) {
    if (err instanceof MlServiceError) {
      res.status(err.statusCode).json({ success: false, error: { code: err.code, message: err.message } });
      return;
    }
    res.status(503).json({ success: false, error: { code: 'ML_MODEL_UNAVAILABLE', message: 'ML model metadata unavailable' } });
  }
});

// ─── GET /api/v1/analysis/history ─────────────────────────────────────────────
analysisRouter.get('/history', requireAuth, async (req: Request, res: Response) => {
  if (isLocalMode()) {
    const db = readLocalDb();
    const analyses = db.analyses
      .filter(a => a.user_id === req.userId)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

    const resumesById = new Map(db.resumes.map(r => [r.id, r]));
    const enriched = analyses.map(a => ({
      ...a,
      resume_file_name: resumesById.get(a.resume_id)?.file_name ?? 'Uploaded Resume',
    }));

    // Compute real dashboard summary metrics from persisted analyses
    const missingCounts = new Map<string, number>();
    for (const a of analyses) {
      for (const s of a.missing_skills ?? []) {
        missingCounts.set(s, (missingCounts.get(s) ?? 0) + 1);
      }
    }
    const topMissingSkills = Array.from(missingCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([skill, count]) => ({ skill, count }));

    res.json({
      success: true,
      data: {
        analyses: enriched,
        summary: {
          totalAnalyses: analyses.length,
          latestScore: analyses[0]?.overall_score ?? null,
          latestAtsScore: analyses[0]?.ats_score ?? null,
          averageScore: analyses.length
            ? Math.round((analyses.reduce((s, a) => s + a.overall_score, 0) / analyses.length) * 10) / 10
            : null,
          topMissingSkills,
        },
      },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: rows, error } = await supabase
    .from('resume_analyses')
    .select('*, resume:resumes(file_name)')
    .eq('user_id', req.userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message: 'Failed to load analysis history' } });
    return;
  }

  const analyses = (rows ?? []).map((r: Record<string, unknown>) => {
    const resObj = r['resume'] as { file_name?: string } | null;
    return {
      ...r,
      resume_file_name: resObj?.file_name ?? 'Resume',
    };
  });

  const missingCounts = new Map<string, number>();
  for (const a of analyses as Array<Record<string, unknown>>) {
    const missing = Array.isArray(a['missing_skills']) ? (a['missing_skills'] as string[]) : [];
    for (const s of missing) {
      missingCounts.set(s, (missingCounts.get(s) ?? 0) + 1);
    }
  }
  const topMissingSkills = Array.from(missingCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([skill, count]) => ({ skill, count }));

  const typed = analyses as unknown as Array<{ overall_score: number; ats_score: number }>;
  res.json({
    success: true,
    data: {
      analyses,
      summary: {
        totalAnalyses: analyses.length,
        latestScore: typed[0]?.overall_score ?? null,
        latestAtsScore: typed[0]?.ats_score ?? null,
        averageScore: typed.length
          ? Math.round((typed.reduce((s, a) => s + Number(a.overall_score), 0) / typed.length) * 10) / 10
          : null,
        topMissingSkills,
      },
    },
  });
});

// ─── GET /api/v1/analysis/:id ─────────────────────────────────────────────────
analysisRouter.get('/:id', requireAuth, async (req: Request, res: Response) => {
  const analysisId = req.params['id'];
  if (!analysisId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    const record = db.analyses.find(a => a.id === analysisId && a.user_id === req.userId);
    if (!record) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Analysis report not found' } });
      return;
    }
    const resume = db.resumes.find(r => r.id === record.resume_id);
    res.json({
      success: true,
      data: {
        analysis: {
          ...record,
          resume_file_name: resume?.file_name ?? 'Resume',
        },
      },
    });
    return;
  }

  const supabase = getSupabaseAdmin();
  const { data: record, error } = await supabase
    .from('resume_analyses')
    .select('*, resume:resumes(file_name)')
    .eq('id', analysisId)
    .eq('user_id', req.userId)
    .maybeSingle();

  if (error || !record) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Analysis report not found' } });
    return;
  }
  res.json({ success: true, data: { analysis: record } });
});

// ─── DELETE /api/v1/analysis/:id ──────────────────────────────────────────────
analysisRouter.delete('/:id', requireAuth, async (req: Request, res: Response) => {
  const analysisId = req.params['id'];
  if (!analysisId) { res.status(400).json({ success: false, error: { code: 'MISSING_ID' } }); return; }

  if (isLocalMode()) {
    const db = readLocalDb();
    const before = db.analyses.length;
    db.analyses = db.analyses.filter(a => !(a.id === analysisId && a.user_id === req.userId));
    if (db.analyses.length === before) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } });
      return;
    }
    writeLocalDb(db);
    res.json({ success: true, data: { deletedId: analysisId } });
    return;
  }

  const supabase = getSupabaseAdmin();
  await supabase.from('resume_analyses').delete().eq('id', analysisId).eq('user_id', req.userId);
  res.json({ success: true, data: { deletedId: analysisId } });
});
