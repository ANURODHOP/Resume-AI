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
  match_tier?: 'Strong Match' | 'Potential Match' | 'Weak Match';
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
    analysis_mode?: 'automatic_profile' | 'custom_jd';
    candidate_profile?: CandidateProfileSummary;
    recommended_roles?: RoleRecommendation[];
    matched_jobs_preview?: RecommendedJobMatch[];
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
  salary_text?: string | null;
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
  match_tier?: 'Strong Match' | 'Potential Match' | 'Weak Match';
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


export type CareerDomainMatch = {
  domain: string;
  fit_score: number;
  matching_skills: string[];
};

export type CandidateProfileSummary = {
  name: string;
  email: string;
  phone: string | null;
  linkedin: string | null;
  github: string | null;
  summary: string | null;
  degree_specialization: string;
  detected_experience_level: string;
  total_experience_years: number;
  internship_count: number;
  project_count: number;
  strongest_skills: string[];
  career_domains: CareerDomainMatch[];
  search_queries: string[];
  capability_summary: string;
};

export type RoleRecommendation = {
  role_title: string;
  domain: string;
  match_score: number;
  match_tier: 'Strong Match' | 'Potential Match' | 'Weak Match';
  why_qualified: string;
  matching_skills: string[];
  missing_qualifications: string[];
};

export type RecommendedJobMatch = DiscoveredJob & {
  salary_text?: string | null;
  ml_score: (JobMLScore & {
    match_tier?: 'Strong Match' | 'Potential Match' | 'Weak Match';
  }) | null;
};

export type AutoRecommendResult = {
  analysisId: string;
  resumeId: string;
  resumeFileName: string;
  candidate_profile: CandidateProfileSummary;
  recommended_roles: RoleRecommendation[];
  available_jobs: RecommendedJobMatch[];
  resume_analysis: MLAnalysisResult;
  parsed_resume: Record<string, unknown>;
  job_provider: {
    available: boolean;
    error: string | null;
    sources: string[];
    total_scored: number;
  };
};

export async function autoRecommendForResume(
  resumeId: string,
  options: { refreshJobs?: boolean } = {},
): Promise<AutoRecommendResult> {
  const qs = options.refreshJobs ? '?refreshJobs=1' : '';
  return apiFetch(`/api/v1/resumes/${resumeId}/auto-recommend${qs}`, {
    method: 'POST',
  });
}
