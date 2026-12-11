import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabase.js';
import {
  generateInterviewQuestions,
  evaluateInterviewAnswers,
  type InterviewQuestion,
  type SessionPayload,
} from '../services/gemini.js';
import { logger } from '../lib/logger.js';
import { z } from 'zod';

export const interviewRouter: Router = Router();

// ─── POST /api/v1/interview/generate-questions ──────────────────────────────
interviewRouter.post('/generate-questions', requireAuth, async (req: Request, res: Response) => {
  const { resumeId, difficulty, type, count } = req.body;

  if (!resumeId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_RESUME_ID' } });
    return;
  }

  const supabase = getSupabaseAdmin();

  // Fetch the resume's parsed JSON
  const { data: resume, error } = await supabase
    .from('resumes')
    .select('parsed_json')
    .eq('id', resumeId)
    .eq('user_id', req.userId)
    .single();

  if (error || !resume || !resume.parsed_json) {
    res.status(404).json({
      success: false,
      error: { code: 'RESUME_NOT_FOUND', message: 'Resume not found or not parsed' },
    });
    return;
  }

  try {
    const result = await generateInterviewQuestions(resume.parsed_json as Record<string, unknown>, {
      difficulty,
      type,
      count,
    });
    res.json({ success: true, data: result });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to generate interview questions');
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// ─── POST /api/v1/interview/sessions ──────────────────────────────────────────
const CreateSessionSchema = z.object({
  resumeId: z.string().uuid(),
  questions: z.array(z.any()), // array of InterviewQuestion
});

interviewRouter.post('/sessions', requireAuth, async (req: Request, res: Response) => {
  const parsed = CreateSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', details: parsed.error } });
    return;
  }

  const { resumeId, questions } = parsed.data;
  const supabase = getSupabaseAdmin();

  const { data: session, error } = await supabase
    .from('interview_sessions')
    .insert({
      user_id: req.userId,
      resume_id: resumeId,
      status: 'active',
      questions: questions,
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();

  if (error || !session) {
    logger.error({ error }, 'Failed to create interview session');
    res.status(500).json({ success: false, error: { code: 'DB_ERROR' } });
    return;
  }

  res.json({ success: true, data: { sessionId: session.id } });
});

// ─── PATCH /api/v1/interview/sessions/:id/submit ──────────────────────────────
const SubmitSessionSchema = z.object({
  answers: z.array(z.object({ questionId: z.string(), text: z.string() })).min(1, 'At least one answer is required'),
  metrics: z.record(z.unknown()),
  violations: z.array(z.record(z.unknown())),
  durationSeconds: z.number().optional(),
});

interviewRouter.patch('/sessions/:id/submit', requireAuth, async (req: Request, res: Response) => {
  const sessionId = req.params['id'];
  if (!sessionId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const parsed = SubmitSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', details: parsed.error } });
    return;
  }

  const { answers, metrics, violations, durationSeconds } = parsed.data;
  const supabase = getSupabaseAdmin();

  // Fetch session to get the original questions
  const { data: session, error: fetchError } = await supabase
    .from('interview_sessions')
    .select('questions, status')
    .eq('id', sessionId)
    .eq('user_id', req.userId)
    .single();

  if (fetchError || !session) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND' } });
    return;
  }

  if (session.status === 'completed') {
    res.status(400).json({ success: false, error: { code: 'ALREADY_COMPLETED' } });
    return;
  }

  try {
    const questions = session.questions as InterviewQuestion[];
    
    // Call Gemini to evaluate
    const report = await evaluateInterviewAnswers(questions, { answers, metrics, violations });

    // Update session in database
    const { error: updateError } = await supabase
      .from('interview_sessions')
      .update({
        status: 'completed',
        answers: answers as any,
        metrics: metrics as any,
        violations: violations as any,
        report: report as any,
        duration_seconds: durationSeconds,
        completed_at: new Date().toISOString(),
      })
      .eq('id', sessionId);

    if (updateError) {
      logger.error({ updateError }, 'Failed to save completed session');
      res.status(500).json({ success: false, error: { code: 'DB_ERROR' } });
      return;
    }

    res.json({ success: true, data: { report } });
  } catch (err: unknown) {
    logger.error({ err }, 'Failed to evaluate session');
    res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR' } });
  }
});

// ─── GET /api/v1/interview/report/:sessionId ──────────────────────────────────
interviewRouter.get('/report/:sessionId', requireAuth, async (req: Request, res: Response) => {
  const sessionId = req.params['sessionId'];
  if (!sessionId) {
    res.status(400).json({ success: false, error: { code: 'MISSING_ID' } });
    return;
  }

  const supabase = getSupabaseAdmin();

  const { data: session, error } = await supabase
    .from('interview_sessions')
    .select(
      'id, status, questions, answers, violations, metrics, report, duration_seconds, started_at, completed_at'
    )
    .eq('id', sessionId)
    .eq('user_id', req.userId)
    .single();

  if (error || !session) {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Session not found' },
    });
    return;
  }

  if (session.status !== 'completed') {
    res.status(202).json({
      success: true,
      data: { status: session.status, message: 'Report not yet ready' },
    });
    return;
  }

  res.json({ success: true, data: session });
});
