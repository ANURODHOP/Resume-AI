'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  analyzeResumeWithML,
  bulkDeleteResumes,
  listDiscoveredJobs,
  listResumes,
  setActiveResume,
  uploadResumes,
  type DiscoveredJob,
  type ResumeAsset,
} from '@/lib/api';
import { MAX_FILES } from '@/lib/stores/useOnboardingStore';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Star,
  Trash2,
  UploadCloud,
} from 'lucide-react';

const ALLOWED_EXTENSIONS = ['.pdf', '.docx'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function UploadAndAnalyzeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialJobId = searchParams.get('jobId');

  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [jobs, setJobs] = useState<DiscoveredJob[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedResumeId, setSelectedResumeId] = useState<string>('');
  const [selectedJobId, setSelectedJobId] = useState<string>(initialJobId ?? '');
  const [jobTitle, setJobTitle] = useState<string>('');
  const [jobDescription, setJobDescription] = useState<string>('');

  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isUploading, setIsUploading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [previewResumeId, setPreviewResumeId] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
        if (primary) setSelectedResumeId((prev) => prev || primary.id);
      }
      if (jobData.status === 'fulfilled') {
        setJobs(jobData.value.jobs);
        if (initialJobId) {
          const matched = jobData.value.jobs.find((j) => j.id === initialJobId);
          if (matched) {
            setSelectedJobId(matched.id);
            setJobTitle(matched.title);
            setJobDescription(matched.description);
          }
        }
      }
    } catch {
      setErrorMsg('Failed to load resumes or jobs. Please check API connection.');
    } finally {
      setLoading(false);
    }
  }, [initialJobId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll while any resume is still parsing/embedding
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

    setIsUploading(true);
    setUploadProgress(25);
    try {
      const progressTimer = setInterval(() => {
        setUploadProgress((p) => (p < 85 ? p + 15 : p));
      }, 250);
      const { resumes: created } = await uploadResumes(validFiles.slice(0, remaining));
      clearInterval(progressTimer);
      setUploadProgress(100);
      setResumes((prev) => [...created, ...prev]);
      if (created[0]) {
        setSelectedResumeId(created[0].id);
      }
      setSuccessMsg(`Uploaded and parsed ${created.length} resume(s) successfully.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
      setTimeout(() => setUploadProgress(0), 600);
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
      }
      setSuccessMsg('Resume deleted.');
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

  const handleRunAnalysis = async (e: React.FormEvent) => {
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

    setIsAnalyzing(true);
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
      setIsAnalyzing(false);
    }
  };

  const selectedResume = resumes.find((r) => r.id === selectedResumeId) ?? null;
  const previewResume = resumes.find((r) => r.id === previewResumeId) ?? null;
  const parsedPreview = previewResume?.parsed_json as Record<string, unknown> | null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">
          Resume Upload &amp; Job Compatibility Analyzer
        </h1>
        <p className="mt-1 text-sm text-[#475569]">
          Upload your PDF or DOCX resume, inspect extracted structure, and evaluate fit against any job description using our trained ML model.
        </p>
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

      {successMsg && (
        <div className="flex items-center gap-2.5 rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3 text-sm text-[#065f46]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* ── Left Column: Upload & Resume Library ───────────────────────── */}
        <div className="space-y-6 lg:col-span-5">
          {/* Drag and drop zone */}
          <div className="card p-5">
            <h2 className="text-sm font-bold text-[#0f172a]">1. Upload Resume (PDF or DOCX)</h2>
            <p className="mt-1 text-xs text-[#64748b]">
              Max 5 MB per file · Up to {MAX_FILES} stored resumes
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
              onClick={() => !isUploading && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
                  fileInputRef.current?.click();
                }
              }}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition ${
                isDragging
                  ? 'border-[#059669] bg-[#ecfdf5]'
                  : 'border-[#cbd5e1] bg-[#f8fafc] hover:border-[#94a3b8]'
              }`}
            >
              <UploadCloud className="h-8 w-8 text-[#059669]" />
              <div className="mt-2 text-sm font-semibold text-[#0f172a]">
                {isUploading ? 'Uploading & parsing…' : 'Drop PDF or DOCX here, or click to browse'}
              </div>
              <div className="mt-1 text-xs text-[#64748b]">
                Extracts contact info, skills, experience, projects &amp; layout signals
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  if (files.length) void handleFilesSelected(files);
                }}
              />
            </div>

            {uploadProgress > 0 && (
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-xs text-[#475569]">
                  <span>Processing document</span>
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
          </div>

          {/* Stored Resumes List */}
          <div className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0f172a]">
                Resume Library ({resumes.length}/{MAX_FILES})
              </h2>
            </div>

            {loading ? (
              <div className="py-6 text-center text-xs text-[#64748b]">Loading resumes…</div>
            ) : resumes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-5 text-center text-xs text-[#64748b]">
                No resumes uploaded yet. Drop a PDF or DOCX above to begin.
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
                            onClick={() =>
                              setPreviewResumeId((cur) => (cur === r.id ? null : r.id))
                            }
                            className="rounded px-2 py-1 text-[11px] font-semibold text-[#475569] hover:bg-[#f1f5f9]"
                          >
                            {previewResumeId === r.id ? 'Hide' : 'Preview'}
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

          {/* Parsed Resume Preview */}
          {previewResume && parsedPreview && (
            <div className="card p-5">
              <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-3">
                <h3 className="text-sm font-bold text-[#0f172a]">
                  Parsed Preview: {previewResume.file_name}
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewResumeId(null)}
                  className="text-xs font-medium text-[#64748b] hover:text-[#0f172a]"
                >
                  Close
                </button>
              </div>
              <div className="mt-3 space-y-2.5 text-xs text-[#475569]">
                <div>
                  <span className="font-semibold text-[#0f172a]">Candidate: </span>
                  {String(parsedPreview['full_name'] || parsedPreview['name'] || 'Not detected')}
                </div>
                <div>
                  <span className="font-semibold text-[#0f172a]">Email: </span>
                  {String(parsedPreview['email'] || 'Not detected')}
                </div>
                <div>
                  <span className="font-semibold text-[#0f172a]">Total Experience: </span>
                  {String(parsedPreview['total_experience'] ?? 0)} yrs
                </div>
                <div>
                  <div className="mb-1 font-semibold text-[#0f172a]">Extracted Skills</div>
                  <div className="flex flex-wrap gap-1">
                    {(Array.isArray(parsedPreview['skills'])
                      ? (parsedPreview['skills'] as string[])
                      : []
                    )
                      .slice(0, 18)
                      .map((s) => (
                        <span key={s} className="badge badge-neutral">
                          {s}
                        </span>
                      ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Right Column: Target Job Description & Analyze Form ────────── */}
        <div className="lg:col-span-7">
          <form onSubmit={handleRunAnalysis} className="card space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-4">
              <div>
                <h2 className="text-base font-bold text-[#0f172a]">
                  2. Target Job Description
                </h2>
                <p className="mt-0.5 text-xs text-[#64748b]">
                  Evaluating:{' '}
                  <span className="font-semibold text-[#0f172a]">
                    {selectedResume ? selectedResume.file_name : 'No resume selected'}
                  </span>
                </p>
              </div>
              <Link href="/dashboard/matches" className="text-xs font-semibold text-[#059669] hover:underline">
                Browse all jobs
              </Link>
            </div>

            {jobs.length > 0 && (
              <div>
                <label htmlFor="discovered-job-select" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
                  Select from Discovered Jobs (optional)
                </label>
                <select
                  id="discovered-job-select"
                  className="select"
                  value={selectedJobId}
                  onChange={(e) => handleSelectDiscoveredJob(e.target.value)}
                >
                  <option value="">— Or paste a custom job description below —</option>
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
                placeholder="e.g., Senior Full-Stack Engineer or Machine Learning Engineer"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="job-desc-textarea" className="mb-1.5 block text-xs font-semibold text-[#0f172a]">
                Job Description *
              </label>
              <textarea
                id="job-desc-textarea"
                rows={12}
                className="textarea"
                placeholder="Paste the full job description, required skills, preferred qualifications, and responsibilities..."
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                required
              />
              <div className="mt-1.5 flex justify-between text-[11px] text-[#64748b]">
                <span>Minimum 20 characters required</span>
                <span className="font-mono">{jobDescription.length} chars</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e2e8f0] pt-4">
              <div className="text-xs text-[#64748b]">
                Scored locally by our trained ML pipeline + Sentence Transformers + ATS engine.
              </div>
              <button
                type="submit"
                disabled={isAnalyzing || !selectedResume || selectedResume.status !== 'ready'}
                className="btn btn-primary btn-lg"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Running ML Analysis…
                  </>
                ) : (
                  <>
                    Analyze Resume Fit
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function UploadPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#64748b]">Loading workspace…</div>}>
      <UploadAndAnalyzeInner />
    </Suspense>
  );
}
