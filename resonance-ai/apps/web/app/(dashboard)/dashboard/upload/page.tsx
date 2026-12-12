'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  analyzeResumeWithML,
  autoRecommendForResume,
  bulkDeleteResumes,
  listDiscoveredJobs,
  listResumes,
  setActiveResume,
  uploadResumes,
  type AutoRecommendResult,
  type DiscoveredJob,
  type RecommendedJobMatch,
  type ResumeAsset,
} from '@/lib/api';
import { MAX_FILES } from '@/lib/stores/useOnboardingStore';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderGit2,
  GraduationCap,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Star,
  Target,
  Trash2,
  UploadCloud,
  UserCheck,
  X,
} from 'lucide-react';

const ALLOWED_EXTENSIONS = ['.pdf', '.docx'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

const PROGRESS_STEPS = [
  'Reading your resume',
  'Extracting your skills and experience',
  'Understanding your career profile',
  'Finding suitable job opportunities',
  'Calculating compatibility scores',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function tierBadgeClass(tier?: string): string {
  if (tier === 'Strong Match') return 'badge-emerald';
  if (tier === 'Potential Match') return 'badge-warning';
  return 'badge-neutral';
}

function formatSalary(job: RecommendedJobMatch): string | null {
  if (job.salary_text) return job.salary_text;
  if (job.salary_min && job.salary_max) {
    const cur = job.salary_currency || 'USD';
    return `${cur} ${job.salary_min.toLocaleString()} – ${job.salary_max.toLocaleString()}`;
  }
  if (job.salary_min) {
    return `${job.salary_currency || 'USD'} ${job.salary_min.toLocaleString()}+`;
  }
  return null;
}

function UploadAndAutoMatchInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialJobId = searchParams.get('jobId');

  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [jobs, setJobs] = useState<DiscoveredJob[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedResumeId, setSelectedResumeId] = useState<string>('');
  const [autoResult, setAutoResult] = useState<AutoRecommendResult | null>(null);
  const [jobTierFilter, setJobTierFilter] = useState<'ALL' | 'Strong Match' | 'Potential Match' | 'Weak Match'>('ALL');
  const [activeJobModal, setActiveJobModal] = useState<RecommendedJobMatch | null>(null);
  const [analyzingSpecificJobId, setAnalyzingSpecificJobId] = useState<string | null>(null);

  // Optional custom job description section (collapsed unless opened or ?jobId= passed)
  const [showCustomJd, setShowCustomJd] = useState<boolean>(Boolean(initialJobId));
  const [selectedJobId, setSelectedJobId] = useState<string>(initialJobId ?? '');
  const [jobTitle, setJobTitle] = useState<string>('');
  const [jobDescription, setJobDescription] = useState<string>('');

  // Upload & 5-stage progress state
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isPipelineRunning, setIsPipelineRunning] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(-1);
  const [isAnalyzingCustom, setIsAnalyzingCustom] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const runAutoRecommend = useCallback(
    async (resumeId: string, refreshJobs = false) => {
      setErrorMsg(null);
      setIsPipelineRunning(true);
      setActiveStepIndex(2); // Understanding your career profile

      const stepTimer1 = setTimeout(() => setActiveStepIndex((s) => (s < 3 ? 3 : s)), 1200);
      const stepTimer2 = setTimeout(() => setActiveStepIndex((s) => (s < 4 ? 4 : s)), 2600);

      try {
        const result = await autoRecommendForResume(resumeId, { refreshJobs });
        clearTimeout(stepTimer1);
        clearTimeout(stepTimer2);
        setActiveStepIndex(5);
        setAutoResult(result);
        setSuccessMsg(
          `Profile analyzed for ${result.candidate_profile.name}. Matched ${result.recommended_roles.length} suitable role(s) and scored ${result.available_jobs.length} live job opening(s).`,
        );
        setTimeout(() => {
          resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 150);
      } catch (err) {
        clearTimeout(stepTimer1);
        clearTimeout(stepTimer2);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Automatic resume profiling or job matching failed. Please retry.',
        );
      } finally {
        setIsPipelineRunning(false);
      }
    },
    [],
  );

  const loadData = useCallback(async () => {
    try {
      const [resData, jobData] = await Promise.allSettled([
        listResumes(),
        listDiscoveredJobs({ limit: 30 }),
      ]);
      if (resData.status === 'fulfilled') {
        const list = resData.value.resumes;
        setResumes(list);
        const primary = list.find((r) => r.is_primary) ?? list[0];
        if (primary) {
          setSelectedResumeId((prev) => prev || primary.id);
        }
      }
      if (jobData.status === 'fulfilled') {
        setJobs(jobData.value.jobs);
        if (initialJobId) {
          const matched = jobData.value.jobs.find((j) => j.id === initialJobId);
          if (matched) {
            setSelectedJobId(matched.id);
            setJobTitle(matched.title);
            setJobDescription(matched.description);
            setShowCustomJd(true);
          }
        }
      }
    } catch {
      setErrorMsg('Failed to load workspace data. Please verify the API service is running.');
    } finally {
      setLoading(false);
    }
  }, [initialJobId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll while any resume is still asynchronously parsing
  useEffect(() => {
    const hasPending = resumes.some((r) =>
      ['pending', 'parsing', 'embedding'].includes(r.status),
    );
    if (!hasPending) return;
    const timer = setInterval(() => {
      void listResumes().then(({ resumes: updated }) => setResumes(updated)).catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [resumes]);

  const validateFiles = (files: File[]): File[] => {
    const valid: File[] = [];
    for (const f of files) {
      const lower = f.name.toLowerCase();
      const validExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
      if (!validExt) {
        setErrorMsg(`Unsupported file "${f.name}". Only PDF and DOCX files are allowed.`);
        continue;
      }
      if (f.size > MAX_SIZE_BYTES || f.size === 0) {
        setErrorMsg(`File "${f.name}" must be non-empty and under 5 MB.`);
        continue;
      }
      valid.push(f);
    }
    return valid;
  };

  const handleFilesSelected = async (rawFiles: File[]) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const validFiles = validateFiles(rawFiles);
    if (validFiles.length === 0) return;

    const remaining = MAX_FILES - resumes.length;
    if (remaining <= 0) {
      setErrorMsg(`Maximum of ${MAX_FILES} resumes reached. Delete an older resume first.`);
      return;
    }

    setIsPipelineRunning(true);
    setActiveStepIndex(0); // 1. Reading your resume
    setUploadProgress(20);

    try {
      const progressTimer = setInterval(() => {
        setUploadProgress((p) => (p < 85 ? p + 15 : p));
        setActiveStepIndex((s) => (s < 1 ? 1 : s)); // 2. Extracting skills & experience
      }, 300);

      const { resumes: created } = await uploadResumes(validFiles.slice(0, remaining));
      clearInterval(progressTimer);
      setUploadProgress(100);
      setResumes((prev) => [...created, ...prev]);

      const uploaded = created[0];
      if (uploaded) {
        setSelectedResumeId(uploaded.id);
        if (uploaded.status === 'ready') {
          await runAutoRecommend(uploaded.id, false);
        } else {
          setIsPipelineRunning(false);
          setSuccessMsg('Resume uploaded and queued for background parsing. Click "Discover Matching Jobs" once ready.');
        }
      } else {
        setIsPipelineRunning(false);
      }
    } catch (err) {
      setIsPipelineRunning(false);
      setActiveStepIndex(-1);
      setErrorMsg(err instanceof Error ? err.message : 'Upload or parsing failed.');
    } finally {
      setTimeout(() => setUploadProgress(0), 700);
    }
  };

  const handleSetPrimary = async (id: string) => {
    try {
      await setActiveResume(id);
      setResumes((prev) => prev.map((r) => ({ ...r, is_primary: r.id === id })));
      setSelectedResumeId(id);
      setSuccessMsg('Active resume updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update primary resume.');
    }
  };

  const handleDeleteResume = async (id: string) => {
    try {
      await bulkDeleteResumes([id]);
      setResumes((prev) => prev.filter((r) => r.id !== id));
      if (selectedResumeId === id) {
        const next = resumes.find((r) => r.id !== id);
        setSelectedResumeId(next?.id ?? '');
        if (autoResult?.resumeId === id) setAutoResult(null);
      }
      setSuccessMsg('Resume removed from your library.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete resume.');
    }
  };

  const handleSelectDiscoveredJob = (jobId: string) => {
    setSelectedJobId(jobId);
    const found = jobs.find((j) => j.id === jobId);
    if (found) {
      setJobTitle(found.title);
      setJobDescription(found.description);
    }
  };

  const handleRunCustomAnalysis = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!selectedResumeId) {
      setErrorMsg('Please upload or select a parsed resume first.');
      return;
    }
    if (jobDescription.trim().length < 20) {
      setErrorMsg('Please enter a job description (at least 20 characters) or pick a discovered job.');
      return;
    }

    setIsAnalyzingCustom(true);
    try {
      const result = await analyzeResumeWithML({
        resumeId: selectedResumeId,
        jobId: selectedJobId || undefined,
        jobTitle: jobTitle.trim() || 'Target Role',
        jobDescription: jobDescription.trim(),
      });
      router.push(`/dashboard/analysis/${result.analysisId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ML analysis failed. Please try again.');
      setIsAnalyzingCustom(false);
    }
  };

  const handleDeepAnalyzeMatchedJob = async (job: RecommendedJobMatch) => {
    if (!selectedResumeId) return;
    setAnalyzingSpecificJobId(job.id);
    setErrorMsg(null);
    try {
      const res = await analyzeResumeWithML({
        resumeId: selectedResumeId,
        jobId: job.id,
        jobTitle: job.title,
        jobDescription: job.description,
      });
      router.push(`/dashboard/analysis/${res.analysisId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run deep analysis.');
      setAnalyzingSpecificJobId(null);
    }
  };

  const selectedResume = resumes.find((r) => r.id === selectedResumeId) ?? null;

  const filteredAvailableJobs = (autoResult?.available_jobs ?? []).filter((job) => {
    if (jobTierFilter === 'ALL') return true;
    return job.ml_score?.match_tier === jobTierFilter;
  });

  const parsedData = (autoResult?.parsed_resume ?? {}) as Record<string, unknown>;
  const categorizedSkills = (parsedData['categorized_skills'] as Record<string, string[]> | undefined) ?? {};
  const educationList = (parsedData['education'] as Array<Record<string, unknown>> | undefined) ?? [];
  const experienceList = (parsedData['experience'] as Array<Record<string, unknown>> | undefined) ?? [];
  const projectList = (parsedData['projects'] as Array<Record<string, unknown>> | undefined) ?? [];
  const certifications = (parsedData['certifications'] as string[] | undefined) ?? [];
  const achievements = (parsedData['achievements'] as string[] | undefined) ?? [];

  return (
    <div className="space-y-8">
      {/* ── Page Header ──────────────────────────────────────────────────── */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">
            Upload Resume &amp; Discover Opportunities
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Upload your resume and let ResumeAI discover the opportunities that match your profile.
          </p>
        </div>
        {selectedResume && selectedResume.status === 'ready' && !isPipelineRunning && (
          <button
            type="button"
            onClick={() => void runAutoRecommend(selectedResume.id, false)}
            className="btn btn-primary btn-sm self-start sm:self-auto"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {autoResult?.resumeId === selectedResume.id
              ? 'Re-run Automatic Profile & Matching'
              : 'Extract Profile & Match Jobs'}
          </button>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm text-[#991b1b]"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && !isPipelineRunning && (
        <div className="flex items-center gap-2.5 rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3 text-sm text-[#065f46]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* ── Upload + Resume Library Grid ─────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Drag-and-drop upload */}
        <div className="card p-6 lg:col-span-7">
          <h2 className="text-sm font-bold text-[#0f172a]">
            Upload Resume (PDF or DOCX)
          </h2>
          <p className="mt-1 text-xs text-[#64748b]">
            Automatic extraction &amp; ML matching starts right away — no forms or manual skill entry required.
          </p>

          <div
            role="button"
            tabIndex={0}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleFilesSelected(Array.from(e.dataTransfer.files));
              }
            }}
            onClick={() => !isPipelineRunning && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isPipelineRunning) {
                fileInputRef.current?.click();
              }
            }}
            className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
              isDragging
                ? 'border-[#059669] bg-[#ecfdf5]'
                : 'border-[#cbd5e1] bg-[#f8fafc] hover:border-[#059669]/70'
            }`}
          >
            {isPipelineRunning ? (
              <Loader2 className="h-9 w-9 animate-spin text-[#059669]" />
            ) : (
              <UploadCloud className="h-9 w-9 text-[#059669]" />
            )}
            <div className="mt-3 text-sm font-semibold text-[#0f172a]">
              {isPipelineRunning
                ? 'Analyzing resume & matching real job openings…'
                : 'Drop your PDF or DOCX resume here, or click to browse'}
            </div>
            <div className="mt-1 text-xs text-[#64748b]">
              Max 5 MB · Automatically extracts skills, experience, education &amp; projects
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (fileInputRef.current) fileInputRef.current.value = '';
                if (files.length) void handleFilesSelected(files);
              }}
            />
          </div>

          {uploadProgress > 0 && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-[#475569]">
                <span>Uploading document</span>
                <span className="font-mono">{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                <div
                  className="h-full rounded-full bg-[#059669] transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* 5-Stage Meaningful Progress Sequence */}
          {(isPipelineRunning || activeStepIndex >= 0) && (
            <div className="mt-5 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-4">
              <div className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#475569]">
                Analysis Pipeline Progress
              </div>
              <ol className="space-y-2">
                {PROGRESS_STEPS.map((label, idx) => {
                  const done = activeStepIndex > idx;
                  const current = isPipelineRunning && activeStepIndex === idx;
                  return (
                    <li key={label} className="flex items-center gap-2.5 text-xs">
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" />
                      ) : current ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#059669]" />
                      ) : (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[#cbd5e1] text-[10px] font-mono text-[#64748b]">
                          {idx + 1}
                        </span>
                      )}
                      <span
                        className={
                          done
                            ? 'font-medium text-[#065f46]'
                            : current
                              ? 'font-semibold text-[#0f172a]'
                              : 'text-[#64748b]'
                        }
                      >
                        {idx + 1}. {label}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>

        {/* Resume Library */}
        <div className="card p-6 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0f172a]">
              Saved Resumes ({resumes.length}/{MAX_FILES})
            </h2>
            <span className="text-[11px] text-[#64748b]">Click to select</span>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-[#64748b]">Loading saved resumes…</div>
          ) : resumes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-6 text-center text-xs text-[#64748b]">
              No resumes uploaded yet. Drop a PDF or DOCX on the left to start automatic discovery.
            </div>
          ) : (
            <div className="space-y-2.5">
              {resumes.map((r) => {
                const isSelected = r.id === selectedResumeId;
                return (
                  <div
                    key={r.id}
                    className={`rounded-lg border p-3 transition ${
                      isSelected
                        ? 'border-[#059669] bg-[#ecfdf5]/50'
                        : 'border-[#e2e8f0] bg-white hover:border-[#cbd5e1]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedResumeId(r.id)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                      >
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-[#0f172a]">
                            {r.file_name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#64748b]">
                            <span>{formatBytes(r.file_size_bytes)}</span>
                            <span>·</span>
                            <span className="capitalize">{r.status}</span>
                            {r.is_primary && (
                              <span className="badge badge-emerald py-0 text-[10px]">Primary</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        {!r.is_primary && (
                          <button
                            type="button"
                            onClick={() => handleSetPrimary(r.id)}
                            title="Set as primary resume"
                            className="rounded p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#059669]"
                          >
                            <Star className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedResumeId(r.id);
                            if (r.status === 'ready') void runAutoRecommend(r.id, false);
                          }}
                          disabled={r.status !== 'ready' || isPipelineRunning}
                          className="rounded px-2 py-1 text-[11px] font-semibold text-[#059669] hover:bg-[#ecfdf5] disabled:opacity-40"
                        >
                          Match Jobs
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteResume(r.id)}
                          title="Delete resume"
                          className="rounded p-1.5 text-[#64748b] hover:bg-[#fef2f2] hover:text-[#dc2626]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          AUTOMATIC PROFILE, RECOMMENDED ROLES, LIVE JOBS & RESUME ANALYSIS
         ══════════════════════════════════════════════════════════════════════ */}
      {autoResult && (
        <div ref={resultsRef} className="space-y-8 border-t border-[#e2e8f0] pt-6">
          {/* ── TOP SECTION: Candidate Overview & Primary Scores ─────────── */}
          <section className="card p-6">
            <div className="flex flex-col justify-between gap-4 border-b border-[#e2e8f0] pb-5 lg:flex-row lg:items-center">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge badge-emerald">
                    {autoResult.candidate_profile.detected_experience_level}
                  </span>
                  {autoResult.candidate_profile.career_domains.map((dom) => (
                    <span key={dom.domain} className="badge badge-info">
                      {dom.domain}
                    </span>
                  ))}
                </div>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#0f172a]">
                  {autoResult.candidate_profile.name || 'Candidate Profile'}
                </h2>
                <p className="mt-1 max-w-3xl text-sm text-[#475569]">
                  {autoResult.candidate_profile.capability_summary}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-4 py-3 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Resume Score (ML)
                  </div>
                  <div className="mt-0.5 font-mono text-2xl font-bold text-[#0f172a]">
                    {Math.round(autoResult.resume_analysis.overall_job_match)}
                    <span className="text-xs font-normal text-[#64748b]">/100</span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-4 py-3 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                    ATS Compatibility
                  </div>
                  <div className="mt-0.5 font-mono text-2xl font-bold text-[#059669]">
                    {Math.round(autoResult.resume_analysis.ats_compatibility)}
                    <span className="text-xs font-normal text-[#64748b]">/100</span>
                  </div>
                </div>
                <Link
                  href={`/dashboard/analysis/${autoResult.analysisId}`}
                  className="btn btn-secondary btn-sm"
                >
                  Open Printable Report
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Candidate Profile Structured Grid (Section A) */}
            <div className="mt-5 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {/* Contact & Education */}
              <div className="space-y-3 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-[#0f172a]">
                  <UserCheck className="h-4 w-4 text-[#059669]" />
                  Contact &amp; Credentials
                </div>
                <div className="space-y-1 text-[#475569]">
                  <div>
                    <span className="font-semibold text-[#0f172a]">Email:</span>{' '}
                    {autoResult.candidate_profile.email || 'Not detected'}
                  </div>
                  {autoResult.candidate_profile.phone && (
                    <div>
                      <span className="font-semibold text-[#0f172a]">Phone:</span>{' '}
                      {autoResult.candidate_profile.phone}
                    </div>
                  )}
                  <div>
                    <span className="font-semibold text-[#0f172a]">Experience:</span>{' '}
                    {autoResult.candidate_profile.total_experience_years} yrs
                    {autoResult.candidate_profile.internship_count > 0
                      ? ` (${autoResult.candidate_profile.internship_count} internship${autoResult.candidate_profile.internship_count > 1 ? 's' : ''})`
                      : ''}
                  </div>
                </div>
                {educationList.length > 0 && (
                  <div className="border-t border-[#e2e8f0] pt-2.5">
                    <div className="mb-1 flex items-center gap-1 font-bold text-[#0f172a]">
                      <GraduationCap className="h-3.5 w-3.5 text-[#059669]" />
                      Education
                    </div>
                    {educationList.slice(0, 2).map((ed, i) => (
                      <div key={i} className="text-[#475569]">
                        <span className="font-semibold text-[#0f172a]">
                          {String(ed['degree'] || '')} {String(ed['field'] || '')}
                        </span>
                        {ed['institution'] ? ` · ${String(ed['institution'])}` : ''}
                        {ed['graduation_year'] ? ` (${String(ed['graduation_year'])})` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Strongest Technical Skills */}
              <div className="space-y-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-[#0f172a]">
                  <Target className="h-4 w-4 text-[#059669]" />
                  Strongest Extracted Skills
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {autoResult.candidate_profile.strongest_skills.map((skill) => (
                    <span key={skill} className="badge badge-emerald">
                      {skill}
                    </span>
                  ))}
                </div>
                {[
                  { key: 'programming_languages', label: 'Languages' },
                  { key: 'frameworks', label: 'Frameworks' },
                  { key: 'databases', label: 'Databases' },
                  { key: 'cloud', label: 'Cloud/DevOps' },
                ].map(({ key, label }) => {
                  const arr = categorizedSkills[key] ?? [];
                  if (arr.length === 0) return null;
                  return (
                    <div key={key} className="text-[11px] text-[#475569]">
                      <span className="font-semibold text-[#0f172a]">{label}: </span>
                      {arr.join(', ')}
                    </div>
                  );
                })}
              </div>

              {/* Experience & Internships */}
              <div className="space-y-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-[#0f172a]">
                  <Briefcase className="h-4 w-4 text-[#059669]" />
                  Experience &amp; Internships ({experienceList.length})
                </div>
                {experienceList.length === 0 ? (
                  <p className="text-[#64748b]">
                    No formal work history detected; projects and academic skills prioritized in matching.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {experienceList.slice(0, 3).map((exp, i) => (
                      <div key={i} className="border-b border-[#e2e8f0] pb-1.5 last:border-b-0">
                        <div className="font-semibold text-[#0f172a]">{String(exp['title'] || 'Role')}</div>
                        <div className="text-[#64748b]">
                          {String(exp['company'] || 'Company')} · {String(exp['duration_months'] ?? 0)} mos
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Projects & Certifications */}
              <div className="space-y-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-[#0f172a]">
                  <FolderGit2 className="h-4 w-4 text-[#059669]" />
                  Projects ({projectList.length}) &amp; Certs
                </div>
                {projectList.length === 0 ? (
                  <p className="text-[#64748b]">No standalone Projects section detected.</p>
                ) : (
                  <div className="space-y-1.5">
                    {projectList.slice(0, 3).map((proj, i) => (
                      <div key={i}>
                        <div className="font-semibold text-[#0f172a]">{String(proj['name'] || 'Project')}</div>
                        {Array.isArray(proj['technologies']) && (proj['technologies'] as string[]).length > 0 && (
                          <div className="text-[11px] text-[#64748b]">
                            {(proj['technologies'] as string[]).slice(0, 5).join(', ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {(certifications.length > 0 || achievements.length > 0) && (
                  <div className="border-t border-[#e2e8f0] pt-2">
                    <div className="mb-1 flex items-center gap-1 font-semibold text-[#0f172a]">
                      <Award className="h-3.5 w-3.5 text-[#059669]" />
                      Certifications &amp; Highlights
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-[#475569]">
                      {[...certifications, ...achievements].slice(0, 3).map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* ── SECTION B: Recommended Job Roles ─────────────────────────── */}
          <section className="space-y-4">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-lg font-bold text-[#0f172a]">
                  Recommended Job Roles Fitted to Your Profile
                </h2>
                <p className="text-xs text-[#64748b]">
                  Ranked by our trained ML model from your extracted skills, projects, education, and experience level.
                </p>
              </div>
              <div className="text-xs text-[#64748b]">
                Search queries used:{' '}
                <span className="font-mono text-[#0f172a]">
                  {autoResult.candidate_profile.search_queries.join(', ')}
                </span>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {autoResult.recommended_roles.map((role) => (
                <article key={role.role_title} className="card flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                          {role.domain}
                        </span>
                        <h3 className="mt-0.5 text-base font-bold text-[#0f172a]">
                          {role.role_title}
                        </h3>
                      </div>
                      <span className={`badge ${tierBadgeClass(role.match_tier)} shrink-0`}>
                        {role.match_tier}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-[#0f172a]">
                        {Math.round(role.match_score)}/100
                      </span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e2e8f0]">
                        <div
                          className="h-full rounded-full bg-[#059669]"
                          style={{ width: `${Math.min(100, Math.round(role.match_score))}%` }}
                        />
                      </div>
                    </div>

                    <p className="mt-3 text-xs leading-relaxed text-[#475569]">
                      {role.why_qualified}
                    </p>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-[#f1f5f9] pt-3 text-xs">
                    {role.matching_skills.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {role.matching_skills.slice(0, 5).map((s) => (
                          <span key={s} className="badge badge-emerald py-0 text-[10px]">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    {role.missing_qualifications.length > 0 && (
                      <div className="text-[11px] text-[#991b1b]">
                        <span className="font-semibold">Missing: </span>
                        {role.missing_qualifications.slice(0, 4).join(', ')}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* ── SECTION C: Available Live Job Opportunities ──────────────── */}
          <section className="space-y-4">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-lg font-bold text-[#0f172a]">
                  Available Job Opportunities ({filteredAvailableJobs.length})
                </h2>
                <p className="text-xs text-[#64748b]">
                  Real public job listings ({autoResult.job_provider.sources.join(', ') || 'job feed'}) scored individually by our trained ML pipeline.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(['ALL', 'Strong Match', 'Potential Match', 'Weak Match'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setJobTierFilter(tier)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      jobTierFilter === tier
                        ? 'border-[#059669] bg-[#059669] text-white'
                        : 'border-[#e2e8f0] bg-white text-[#475569] hover:border-[#cbd5e1]'
                    }`}
                  >
                    {tier === 'ALL' ? 'All Matches' : tier}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void runAutoRecommend(autoResult.resumeId, true)}
                  disabled={isPipelineRunning}
                  className="btn btn-secondary btn-sm"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isPipelineRunning ? 'animate-spin' : ''}`} />
                  Refresh Jobs
                </button>
              </div>
            </div>

            {autoResult.job_provider.error && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-xs text-[#92400e]">
                <span>
                  Notice from live job feed: {autoResult.job_provider.error}. Showing cached real listings if available.
                </span>
                <button
                  type="button"
                  onClick={() => void runAutoRecommend(autoResult.resumeId, true)}
                  className="font-semibold underline"
                >
                  Retry Fetching Jobs
                </button>
              </div>
            )}

            {filteredAvailableJobs.length === 0 ? (
              <div className="card p-8 text-center text-xs text-[#64748b]">
                No jobs matched this filter. Switch filter tabs or click Refresh Jobs to fetch openings.
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredAvailableJobs.slice(0, 12).map((job) => {
                  const score = job.ml_score;
                  const salaryLabel = formatSalary(job);
                  return (
                    <article key={job.id} className="card flex flex-col justify-between p-5">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="text-base font-bold text-[#0f172a]">{job.title}</h3>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                              <span className="inline-flex items-center gap-1 font-semibold">
                                <Building2 className="h-3.5 w-3.5 text-[#64748b]" />
                                {job.company}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5 text-[#64748b]" />
                                {job.location}
                              </span>
                            </div>
                          </div>

                          {score && (
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span className={`badge ${tierBadgeClass(score.match_tier)} font-mono`}>
                                {Math.round(score.overall_score)}/100 · {score.match_tier ?? 'Scored'}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap gap-1.5">
                          <span className="badge badge-neutral capitalize">{job.location_type}</span>
                          {job.experience_level && (
                            <span className="badge badge-neutral capitalize">
                              {job.experience_level} level
                            </span>
                          )}
                          {salaryLabel && <span className="badge badge-info">{salaryLabel}</span>}
                          <span className="badge badge-neutral">Source: {job.source}</span>
                        </div>

                        {score && (
                          <div className="mt-3 space-y-1.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs">
                            <div className="text-[#475569]">{score.experience_compatibility}</div>
                            {score.matching_skills.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="font-semibold text-[#065f46]">Matched:</span>
                                {score.matching_skills.slice(0, 5).map((s) => (
                                  <span key={s} className="badge badge-emerald py-0 text-[10px]">
                                    {s}
                                  </span>
                                ))}
                              </div>
                            )}
                            {score.missing_skills.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="font-semibold text-[#991b1b]">Missing:</span>
                                {score.missing_skills.slice(0, 5).map((s) => (
                                  <span key={s} className="badge badge-error py-0 text-[10px]">
                                    {s}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#f1f5f9] pt-3">
                        <button
                          type="button"
                          onClick={() => setActiveJobModal(job)}
                          className="btn btn-ghost btn-sm"
                        >
                          View Description
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleDeepAnalyzeMatchedJob(job)}
                            disabled={analyzingSpecificJobId === job.id}
                            className="btn btn-secondary btn-sm"
                          >
                            {analyzingSpecificJobId === job.id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Analyzing…
                              </>
                            ) : (
                              'Full ML Report'
                            )}
                          </button>
                          {job.apply_url && (
                            <a
                              href={job.apply_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn btn-primary btn-sm"
                            >
                              Apply
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* ── SECTION D: Resume Analysis, ATS & Recommendations ────────── */}
          <section className="grid gap-6 lg:grid-cols-12">
            <div className="card p-6 lg:col-span-6">
              <h2 className="flex items-center gap-2 text-base font-bold text-[#0f172a]">
                <FileCheck2 className="h-4 w-4 text-[#059669]" />
                Resume &amp; ATS Compatibility Breakdown
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                {[
                  { label: 'Skill Match', val: autoResult.resume_analysis.skill_match },
                  { label: 'Experience Match', val: autoResult.resume_analysis.experience_match },
                  { label: 'Project Relevance', val: autoResult.resume_analysis.project_relevance },
                  { label: 'Education Match', val: autoResult.resume_analysis.education_match },
                ].map((m) => (
                  <div key={m.label} className="rounded-lg border border-[#e2e8f0] p-3">
                    <div className="flex justify-between font-medium">
                      <span className="text-[#475569]">{m.label}</span>
                      <span className="font-mono font-bold text-[#0f172a]">{Math.round(m.val)}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                      <div
                        className="h-full rounded-full bg-[#059669]"
                        style={{ width: `${Math.min(100, m.val)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {autoResult.resume_analysis.ats_report?.formatting_issues?.length > 0 && (
                <div className="mt-4 rounded-lg border border-[#fde68a] bg-[#fffbeb] p-3.5 text-xs text-[#92400e]">
                  <div className="mb-1 flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    ATS Formatting Notes
                  </div>
                  <ul className="list-disc space-y-1 pl-4">
                    {autoResult.resume_analysis.ats_report.formatting_issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="card p-6 lg:col-span-6">
              <h2 className="text-base font-bold text-[#0f172a]">
                Skill Gaps &amp; Improvement Suggestions
              </h2>
              {autoResult.resume_analysis.missing_skills.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 text-xs font-semibold text-[#991b1b]">
                    Priority Skills to Build for Your Top Target Role
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {autoResult.resume_analysis.missing_skills.map((s) => (
                      <span key={s} className="badge badge-error">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <ul className="mt-4 space-y-2">
                {autoResult.resume_analysis.recommendations.map((rec, i) => (
                  <li
                    key={i}
                    className="flex gap-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs leading-relaxed text-[#0f172a]"
                  >
                    <span className="font-mono font-bold text-[#059669]">0{i + 1}</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          OPTIONAL: Compare Resume Against a Specific Job Description
         ══════════════════════════════════════════════════════════════════════ */}
      <section className="card overflow-hidden">
        <button
          type="button"
          onClick={() => setShowCustomJd((v) => !v)}
          aria-expanded={showCustomJd}
          className="flex w-full items-center justify-between px-6 py-4 text-left hover:bg-[#f8fafc]"
        >
          <div>
            <div className="text-sm font-bold text-[#0f172a]">
              Want to check your resume against a specific job? (Optional)
            </div>
            <div className="mt-0.5 text-xs text-[#64748b]">
              Expand only if you want to paste a custom job description or pick a single role for targeted scoring.
            </div>
          </div>
          {showCustomJd ? (
            <ChevronUp className="h-4 w-4 text-[#64748b]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#64748b]" />
          )}
        </button>

        {showCustomJd && (
          <form onSubmit={handleRunCustomAnalysis} className="space-y-4 border-t border-[#e2e8f0] p-6">
            {jobs.length > 0 && (
              <div>
                <label htmlFor="discovered-job-select" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
                  Or Pick from Discovered Jobs
                </label>
                <select
                  id="discovered-job-select"
                  className="select"
                  value={selectedJobId}
                  onChange={(e) => handleSelectDiscoveredJob(e.target.value)}
                >
                  <option value="">— Paste a custom job description below —</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} — {j.company} ({j.location})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="job-title-input" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
                Target Role Title
              </label>
              <input
                id="job-title-input"
                type="text"
                className="input"
                placeholder="e.g., Machine Learning Engineer or Full-Stack Developer"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="job-desc-textarea" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
                Job Description
              </label>
              <textarea
                id="job-desc-textarea"
                rows={8}
                className="textarea"
                placeholder="Paste the job description here to compare against your selected resume..."
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                required
              />
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={isAnalyzingCustom || !selectedResume || selectedResume.status !== 'ready'}
                className="btn btn-primary"
              >
                {isAnalyzingCustom ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Running Targeted Analysis…
                  </>
                ) : (
                  <>
                    Analyze Specific Job Fit
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* ── Job Description Detail Modal ─────────────────────────────────── */}
      {activeJobModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="card max-h-[85vh] w-full max-w-2xl overflow-y-auto p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#e2e8f0] pb-4">
              <div>
                <h2 className="text-lg font-bold text-[#0f172a]">{activeJobModal.title}</h2>
                <p className="mt-0.5 text-xs text-[#475569]">
                  {activeJobModal.company} · {activeJobModal.location} · Source: {activeJobModal.source}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveJobModal(null)}
                aria-label="Close job description"
                className="rounded-md p-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-[#334155]">
              {activeJobModal.description}
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-[#e2e8f0] pt-4">
              <button
                type="button"
                onClick={() => setActiveJobModal(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
              {activeJobModal.apply_url && (
                <a
                  href={activeJobModal.apply_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  Apply on Original Site
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function UploadPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#64748b]">Loading workspace…</div>}>
      <UploadAndAutoMatchInner />
    </Suspense>
  );
}
