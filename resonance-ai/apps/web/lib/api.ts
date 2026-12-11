'use client';

/**
 * lib/api.ts
 *
 * Typed API client for all Resonance AI server interactions.
 *
 * Each function:
 *   1. Retrieves the current Supabase session token from the browser client
 *   2. Attaches it as a Bearer Authorization header
 *   3. Makes the request and normalises errors
 *
 * This module is the ONLY place in the frontend that knows the API base URL —
 * all components import from here, never from process.env directly.
 */

import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';

const API_BASE =
  process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000';

async function getBearerToken(): Promise<string> {
  if (!isSupabaseConfigured()) {
    return 'local-dev-token';
  }
  const supabase = createClient();

  // First, get the current cached session
  const { data: { session: cached } } = await supabase.auth.getSession();

  if (!cached) {
    throw new Error('Not authenticated — no active Supabase session.');
  }

  // Check if token expires within the next 60 seconds (or is already expired)
  const expiresAt = cached.expires_at ?? 0;          // Unix timestamp in seconds
  const nowSecs   = Math.floor(Date.now() / 1000);
  const needsRefresh = expiresAt - nowSecs < 60;

  if (needsRefresh) {
    // Attempt a silent token refresh
    const { data: { session: refreshed }, error } = await supabase.auth.refreshSession();
    if (error || !refreshed?.access_token) {
      // If refresh fails, try the cached token anyway (may still work if clock skew)
      if (!cached.access_token) throw new Error('Session expired — please sign in again.');
      return cached.access_token;
    }
    return refreshed.access_token;
  }

  return cached.access_token;
}

// ─── Generic fetch wrapper ────────────────────────────────────────────────────
async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  isMultipart = false,
): Promise<T> {
  const token = await getBearerToken();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(isMultipart ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as Record<string, string> | undefined),
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const json = (await response.json()) as { success: boolean; data?: T; error?: { code: string; message: string } };

  if (!response.ok || !json.success) {
    const msg = json.error?.message ?? `API error ${response.status}`;
    throw new Error(msg);
  }

  return json.data as T;
}

// ─── Types ────────────────────────────────────────────────────────────────────
export type ResumeAsset = {
  id: string;
  file_name: string;
  file_url: string;
  file_size_bytes: number;
  status: 'pending' | 'parsing' | 'embedding' | 'ready' | 'error';
  is_primary: boolean;
  storage_path: string;
  created_at: string;
  parsed_json: Record<string, unknown> | null;
};

export type UserProfile = {
  id: string;
  full_name: string;
  country: string;
  onboarded_at: string | null;
  created_at: string;
};

// ─── Onboarding ───────────────────────────────────────────────────────────────

/**
 * POST /api/v1/user/onboard
 * Saves Step 1 onboarding data (name + country) and marks the profile as onboarded.
 */
export async function onboardUser(data: {
  fullName: string;
  country: string;
}): Promise<void> {
  await apiFetch('/api/v1/user/onboard', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

/**
 * GET /api/v1/user/profile
 * Returns the current user's profile (used to check onboarded_at).
 */
export async function getUserProfile(): Promise<{ profile: UserProfile | null }> {
  return apiFetch('/api/v1/user/profile');
}

// ─── Resume Management ────────────────────────────────────────────────────────

/**
 * POST /api/v1/resumes/upload
 * Accepts an array of File objects and uploads them as multipart/form-data.
 * Returns the newly created resume asset records.
 */
export async function uploadResumes(files: File[]): Promise<{ resumes: ResumeAsset[] }> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }
  return apiFetch('/api/v1/resumes/upload', { method: 'POST', body: formData }, true);
}

/**
 * GET /api/v1/resumes
 * Lists all resumes for the authenticated user, ordered by creation date desc.
 */
export async function listResumes(): Promise<{ resumes: ResumeAsset[] }> {
  return apiFetch('/api/v1/resumes');
}

/**
 * DELETE /api/v1/resumes/bulk
 * Deletes multiple resumes by ID. Purges files from Supabase Storage.
 * Returns the IDs that were successfully deleted.
 */
export async function bulkDeleteResumes(ids: string[]): Promise<{ deletedIds: string[] }> {
  return apiFetch('/api/v1/resumes/bulk', {
    method: 'DELETE',
    body: JSON.stringify({ ids }),
  });
}

/**
 * PATCH /api/v1/resumes/:id/set-active
 * Sets the given resume as the user's primary/active resume.
 * Flips all others to is_primary = false at the DB level.
 */
export async function setActiveResume(id: string): Promise<{ resume: ResumeAsset }> {
  return apiFetch(`/api/v1/resumes/${id}/set-active`, { method: 'PATCH' });
}

// ─── Bullet Rewriter ──────────────────────────────────────────────────────────

export type BulletRewrite = {
  original:      string;
  rewritten:     string;
  xyz_score:     number;
  feedback:      string;
  action_verb:   string;
  keywords_used: string[];
};

export type BulletRewriteResult = {
  rewrites: BulletRewrite[];
};

export type ResumeChange = {
  priority:   'critical' | 'recommended' | 'optional';
  location:   string;
  issue:      string;
  suggestion: string;
};

export type ResumeSection = {
  name:    string;
  score:   number;
  changes: ResumeChange[];
};

export type ResumeAnalysis = {
  overall_score: number;
  summary:       string;
  sections:      ResumeSection[];
};

export type RewriteOptions = {
  jobDescription?: string;
  notes?: string;
};

export async function rewriteBullets(
  resumeId: string,
  bullets: string[],
  options: RewriteOptions = {},
): Promise<BulletRewriteResult> {
  return apiFetch(`/api/v1/resumes/${resumeId}/rewrite`, {
    method: 'POST',
    body: JSON.stringify({ bullets, ...options }),
  });
}

export async function reviewResumeFull(
  resumeId: string,
  options: RewriteOptions = {},
): Promise<{ analysis: ResumeAnalysis }> {
  return apiFetch(`/api/v1/resumes/${resumeId}/full-review`, {
    method: 'POST',
    body: JSON.stringify(options),
  });
}

export async function extractTextFromFile(file: File): Promise<{ text: string }> {
  const formData = new FormData();
  formData.append('file', file);
  return apiFetch('/api/v1/util/extract-text', { method: 'POST', body: formData }, true);
}

// ─── Auto-Fix ─────────────────────────────────────────────────────────────────

export type ResumeFix = {
  section:       string;
  location:      string;
  issue:         string;
  original_text: string;
  fixed_text:    string;
  priority:      'critical' | 'recommended' | 'optional';
};

export type ResumeFixResult = {
  fixes:         ResumeFix[];
  fixed_summary: string;
};

// User-provided context collected before fix generation
export type ResumeContext = {
  yearsOfExperience?: string;
  currentJobTitle?:   string;
  companies?:         string;
  metrics?:           string;
  skills?:            string;
  education?:         string;
  targetRole?:        string;
  careerGapReason?:   string;
};

/**
 * POST /api/v1/resumes/:id/auto-fix
 * Sends the existing analysis + optional user context to generate concrete
 * Before → After text fixes. Context eliminates placeholders like [Metric].
 */
export async function autoFixResume(
  resumeId: string,
  analysis: ResumeAnalysis,
  context?: ResumeContext,
): Promise<ResumeFixResult> {
  return apiFetch(`/api/v1/resumes/${resumeId}/auto-fix`, {
    method: 'POST',
    body: JSON.stringify({ analysis, context }),
  });
}

/**
 * PATCH /api/v1/resumes/:id/apply-fixes
 * Applies the generated fixes in-place to parsed_json in the DB.
 */
export async function applyResumeFixes(
  resumeId: string,
  fixes: ResumeFix[],
): Promise<{ applied: number; total: number }> {
  return apiFetch(`/api/v1/resumes/${resumeId}/apply-fixes`, {
    method: 'PATCH',
    body: JSON.stringify({ fixes }),
  });
}

// ─── Guided Fix ───────────────────────────────────────────────────────────────

export type GuidedInput = {
  issue:      string;
  suggestion: string;
  location:   string;
  section:    string;
  user_input: string;
};

/**
 * POST /api/v1/resumes/:id/guided-fix
 * Sends each detected issue with user context. Context is the source of truth
 * — no generic placeholders are generated.
 */
export async function guidedFixResume(
  resumeId: string,
  guidedInputs: GuidedInput[],
  context?: ResumeContext,
): Promise<ResumeFixResult> {
  return apiFetch(`/api/v1/resumes/${resumeId}/guided-fix`, {
    method: 'POST',
    body: JSON.stringify({ guidedInputs, context }),
  });
}



/**
 * POST /api/v1/resumes/:id/download-resume
 * Downloads the updated DOCX/PDF file with fixes applied.
 * Returns a Blob on success; throws with the server error message on failure.
 */
export async function downloadResumeFile(
  resumeId: string,
  fixes: ResumeFix[],
  format: 'docx' | 'pdf'
): Promise<Blob> {
  const token = await getBearerToken();

  // 90-second timeout — Word COM PDF generation can be slow
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/v1/resumes/${resumeId}/download-resume`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ fixes, format }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Download timed out after 90 seconds. The server is taking too long — please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    // Try to read the server's JSON error message
    let serverMsg = `Server error ${response.status}`;
    try {
      const errBody = await response.json() as { error?: { message?: string } };
      if (errBody?.error?.message) serverMsg = errBody.error.message;
    } catch { /* not JSON */ }
    throw new Error(serverMsg);
  }

  // Confirm we actually got a binary file back (not an accidental JSON response)
  const contentType = response.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json')) {
    // Server returned JSON even with a 2xx — something is wrong
    let body: { error?: { message?: string } } = {};
    try { body = await response.json(); } catch {}
    throw new Error(body?.error?.message ?? 'Server returned JSON instead of a file.');
  }

  return response.blob();
}

/**
 * GET /api/v1/resumes/:id/matches
 * Returns job matches for a given resume ordered by similarity score.
 */
export type JobMatch = {
  id: string;
  similarity_score: number;
  rank: number | null;
  job: {
    id: string;
    title: string;
    company: string;
    location: string;
    location_type: string;
    salary_min: number | null;
    salary_max: number | null;
    apply_url: string | null;
  } | null;
};

export async function getResumeMatches(resumeId: string): Promise<{ matches: JobMatch[] }> {
  return apiFetch(`/api/v1/resumes/${resumeId}/matches`);
}

// ─── User Profile ─────────────────────────────────────────────────────────────

/**
 * PATCH /api/v1/user/profile
 * Updates the user's full name and/or country. At least one field is required.
 */
export async function updateUserProfile(data: {
  fullName?: string;
  country?: string;
}): Promise<{ profile: UserProfile }> {
  return apiFetch('/api/v1/user/profile', {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}


// --- AI Interview Platform ---------------------------------------------------

export enum InterviewState {
  PRE_SETUP = 'PRE_SETUP',
  SYSTEM_CHECK = 'SYSTEM_CHECK',
  ACTIVE_INTERVIEW = 'ACTIVE_INTERVIEW',
  SUBMITTING = 'SUBMITTING',
  REPORT = 'REPORT',
  ENDED = 'ENDED'
}

export type InterviewQuestion = {
  id: string;
  title: string;
  question: string;
  category: string;
  difficulty: string;
  type: 'behavioral' | 'technical' | 'coding' | 'system_design' | 'mixed';
  expectedDuration: number;
  maxWords: number;
  evaluationRubric: string;
  tags: string[];
};

export enum ViolationType {
  TAB_SWITCH = 'TAB_SWITCH',
  WINDOW_BLUR = 'WINDOW_BLUR',
  FULLSCREEN_EXIT = 'FULLSCREEN_EXIT',
  COPY_ATTEMPT = 'COPY_ATTEMPT',
  PASTE_ATTEMPT = 'PASTE_ATTEMPT',
  CUT_ATTEMPT = 'CUT_ATTEMPT',
  RIGHT_CLICK = 'RIGHT_CLICK',
  DEVTOOLS_SHORTCUT = 'DEVTOOLS_SHORTCUT',
  PHONE_DETECTED = 'PHONE_DETECTED',
  MULTIPLE_PEOPLE = 'MULTIPLE_PEOPLE',
  PERSON_MISSING = 'PERSON_MISSING',
  CAMERA_LOST = 'CAMERA_LOST'
}

export type InterviewViolation = {
  id: string;
  type: ViolationType;
  timestamp: string;
  severity: 'low' | 'medium' | 'high';
  metadata?: Record<string, unknown>;
};

export type InterviewReport = {
  overallScore: number;
  technicalAccuracy: number;
  problemSolving: number;
  communication: number;
  completeness: number;
  clarity: number;
  recommendation: 'Hire' | 'Borderline' | 'No Hire';
  strengths: string[];
  weaknesses: string[];
  questionBreakdown: Array<{
    questionId: string;
    question: string;
    userAnswer: string;
    aiScore: number;
    feedback: string;
    idealAnswer: string;
    suggestedImprovement: string;
  }>;
};

export type InterviewSession = {
  id: string;
  status: 'pending' | 'active' | 'completed' | 'error';
  questions: InterviewQuestion[];
  answers?: Array<{ questionId: string; text: string }>;
  violations?: InterviewViolation[];
  metrics?: Record<string, unknown>;
  report?: InterviewReport;
  duration_seconds?: number;
  started_at?: string;
  completed_at?: string;
};

export async function generateInterviewQuestions(data: {
  resumeId: string;
  difficulty: string;
  type: string;
  count: number;
}): Promise<{ questions: InterviewQuestion[] }> {
  return apiFetch('/api/v1/interview/generate-questions', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function createInterviewSession(data: {
  resumeId: string;
  questions: InterviewQuestion[];
}): Promise<{ sessionId: string }> {
  return apiFetch('/api/v1/interview/sessions', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function submitInterviewSession(
  sessionId: string,
  data: {
    answers: Array<{ questionId: string; text: string }>;
    metrics: Record<string, unknown>;
    violations: InterviewViolation[];
    durationSeconds?: number;
  }
): Promise<{ report: InterviewReport }> {
  return apiFetch(`/api/v1/interview/sessions/${sessionId}/submit`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function getInterviewReport(
  sessionId: string
): Promise<{ status: string; message?: string } | InterviewSession> {
  return apiFetch(`/api/v1/interview/report/${sessionId}`);
}

// ─── ML Resume Analysis, ATS & Job Discovery ─────────────────────────────────

export type ATSCheckItem = {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  score: number;
  max_score: number;
  detail: string;
};

export type ATSReport = {
  ats_score: number;
  checks: ATSCheckItem[];
  detected_sections: string[];
  missing_sections: string[];
  formatting_issues: string[];
  keyword_alignment_pct: number;
  matched_keywords: string[];
  missing_keywords: string[];
  suggestions: string[];
  disclaimer: string;
};

export type FeatureContribution = {
  feature: string;
  label: string;
  value: number;
  impact: number;
  direction: 'positive' | 'neutral' | 'negative';
  explanation: string;
};

export type MLAnalysisResult = {
  analysisId: string;
  overall_job_match: number;
  ats_compatibility: number;
  skill_match: number;
  experience_match: number;
  project_relevance: number;
  education_match: number;
  semantic_similarity: number;
  matching_skills: string[];
  partial_skills: string[];
  missing_skills: string[];
  preferred_matching_skills: string[];
  preferred_missing_skills: string[];
  recommendations: string[];
  feature_vector: Record<string, number>;
  feature_contributions: FeatureContribution[];
  ats_report: ATSReport;
  parsed_resume: Record<string, unknown>;
  job_requirements: {
    title: string;
    required_skills: string[];
    preferred_skills: string[];
    all_skills: string[];
    min_years_experience: number | null;
    education_requirements: string[];
    experience_level: string;
  };
  model_info: {
    model_name?: string;
    model_version?: string;
    dataset_version?: string;
    validation_status?: string;
    test_metrics?: Record<string, unknown>;
  };
  disclaimer: string;
};

export type StoredAnalysis = {
  id: string;
  resume_id: string;
  resume_file_name?: string;
  job_id: string | null;
  job_title: string;
  job_description: string;
  overall_score: number;
  ats_score: number;
  skill_match_score: number;
  experience_match_score: number;
  project_relevance_score: number;
  education_match_score: number;
  semantic_similarity: number;
  matching_skills: string[];
  missing_skills: string[];
  partial_skills: string[];
  feature_vector: Record<string, number>;
  explanation: {
    feature_contributions?: FeatureContribution[];
    preferred_matching_skills?: string[];
    preferred_missing_skills?: string[];
    job_requirements?: MLAnalysisResult['job_requirements'];
    parsed_resume?: Record<string, unknown>;
    model_info?: MLAnalysisResult['model_info'];
    disclaimer?: string;
  };
  ats_details: ATSReport;
  recommendations: string[];
  model_version: string;
  created_at: string;
};

export type DiscoveredJob = {
  id: string;
  external_id: string | null;
  source: string;
  title: string;
  company: string;
  description: string;
  location: string;
  location_type: 'remote' | 'onsite' | 'hybrid';
  country: string;
  visa_sponsorship: boolean;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  apply_url: string | null;
  skills_required: string[];
  experience_level: string | null;
  experience_years_min: number | null;
  fetched_at: string;
};

export type JobMLScore = {
  job_id: string;
  overall_score: number;
  ats_score: number;
  skill_match_score: number;
  experience_match_score: number;
  semantic_similarity: number;
  matching_skills: string[];
  missing_skills: string[];
  experience_compatibility: string;
  keyword_alignment_pct: number;
  model_version: string;
};

export async function analyzeResumeWithML(payload: {
  resumeId?: string;
  resumeText?: string;
  jobId?: string;
  jobTitle?: string;
  jobDescription: string;
  file?: File;
}): Promise<MLAnalysisResult> {
  if (payload.file) {
    const fd = new FormData();
    fd.append('file', payload.file);
    fd.append('jobDescription', payload.jobDescription);
    if (payload.jobTitle) fd.append('jobTitle', payload.jobTitle);
    if (payload.jobId) fd.append('jobId', payload.jobId);
    return apiFetch('/api/v1/resumes/analyze', { method: 'POST', body: fd }, true);
  }
  return apiFetch('/api/v1/resumes/analyze', {
    method: 'POST',
    body: JSON.stringify({
      resumeId: payload.resumeId,
      resumeText: payload.resumeText,
      jobId: payload.jobId,
      jobTitle: payload.jobTitle,
      jobDescription: payload.jobDescription,
    }),
  });
}

export async function getAnalysisHistory(): Promise<{
  analyses: StoredAnalysis[];
  summary: {
    totalAnalyses: number;
    latestScore: number | null;
    latestAtsScore: number | null;
    averageScore: number | null;
    topMissingSkills: Array<{ skill: string; count: number }>;
  };
}> {
  return apiFetch('/api/v1/analysis/history');
}

export async function getAnalysisById(id: string): Promise<{ analysis: StoredAnalysis }> {
  return apiFetch(`/api/v1/analysis/${id}`);
}

export async function deleteAnalysisById(id: string): Promise<{ deletedId: string }> {
  return apiFetch(`/api/v1/analysis/${id}`, { method: 'DELETE' });
}

export async function getMlModelInfo(): Promise<Record<string, unknown>> {
  return apiFetch('/api/v1/analysis/model/info');
}

export async function listDiscoveredJobs(params: {
  q?: string;
  location?: string;
  locationType?: string;
  experienceLevel?: string;
  skill?: string;
  limit?: number;
} = {}): Promise<{
  jobs: DiscoveredJob[];
  total: number;
  savedJobIds: string[];
  sources: string[];
  lastUpdated: string | null;
}> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.location) qs.set('location', params.location);
  if (params.locationType) qs.set('locationType', params.locationType);
  if (params.experienceLevel) qs.set('experienceLevel', params.experienceLevel);
  if (params.skill) qs.set('skill', params.skill);
  if (params.limit) qs.set('limit', String(params.limit));
  return apiFetch(`/api/v1/jobs?${qs.toString()}`);
}

export async function syncPublicJobsNow(): Promise<{ synced: number; sources: string[] }> {
  return apiFetch('/api/v1/jobs/sync', { method: 'POST' });
}

export async function matchJobsWithML(payload: {
  resumeId: string;
  jobIds?: string[];
  limit?: number;
}): Promise<{ matches: JobMLScore[] }> {
  return apiFetch('/api/v1/jobs/match', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function toggleSaveJob(jobId: string, save: boolean): Promise<{ saved: boolean }> {
  return apiFetch(`/api/v1/jobs/${jobId}/save`, {
    method: save ? 'POST' : 'DELETE',
  });
}

export async function listSavedJobs(): Promise<{ jobs: DiscoveredJob[] }> {
  return apiFetch('/api/v1/jobs/saved/list');
}

