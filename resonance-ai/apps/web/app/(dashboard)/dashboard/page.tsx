'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  getAnalysisHistory,
  getMlModelInfo,
  getUserProfile,
  listDiscoveredJobs,
  listResumes,
  type DiscoveredJob,
  type ResumeAsset,
  type StoredAnalysis,
} from '@/lib/api';
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Cpu,
  FileText,
  History,
  Upload,
} from 'lucide-react';

export default function DashboardOverviewPage() {
  const [loading, setLoading] = useState(true);
  const [profileName, setProfileName] = useState<string>('');
  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [analyses, setAnalyses] = useState<StoredAnalysis[]>([]);
  const [summary, setSummary] = useState<{
    totalAnalyses: number;
    latestScore: number | null;
    latestAtsScore: number | null;
    averageScore: number | null;
    topMissingSkills: Array<{ skill: string; count: number }>;
  }>({
    totalAnalyses: 0,
    latestScore: null,
    latestAtsScore: null,
    averageScore: null,
    topMissingSkills: [],
  });
  const [jobs, setJobs] = useState<DiscoveredJob[]>([]);
  const [modelInfo, setModelInfo] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [profRes, resList, histRes, jobRes, modRes] = await Promise.allSettled([
          getUserProfile(),
          listResumes(),
          getAnalysisHistory(),
          listDiscoveredJobs({ limit: 4 }),
          getMlModelInfo(),
        ]);

        if (!active) return;
        if (profRes.status === 'fulfilled' && profRes.value.profile) {
          setProfileName(profRes.value.profile.full_name || '');
        }
        if (resList.status === 'fulfilled') {
          setResumes(resList.value.resumes);
        }
        if (histRes.status === 'fulfilled') {
          setAnalyses(histRes.value.analyses);
          setSummary(histRes.value.summary);
        }
        if (jobRes.status === 'fulfilled') {
          setJobs(jobRes.value.jobs);
        }
        if (modRes.status === 'fulfilled') {
          setModelInfo(modRes.value);
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const primaryResume = resumes.find((r) => r.is_primary) ?? resumes[0] ?? null;
  const testMetrics = (modelInfo?.['test_metrics'] as Record<string, unknown> | undefined) ?? {};

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-[#e2e8f0]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-[#e2e8f0]" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* ── Welcome Header ───────────────────────────────────────────────── */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">
            {profileName ? `Welcome back, ${profileName}` : 'Career Intelligence Overview'}
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            {primaryResume
              ? `Active resume: ${primaryResume.file_name}`
              : 'Upload a PDF or DOCX resume to run your first ML compatibility analysis.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/dashboard/matches" className="btn btn-secondary">
            <Briefcase className="h-4 w-4" />
            Browse Jobs
          </Link>
          <Link href="/dashboard/upload" className="btn btn-primary">
            <Upload className="h-4 w-4" />
            Upload &amp; Analyze
          </Link>
        </div>
      </div>

      {/* ── Real Metric Cards ────────────────────────────────────────────── */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#64748b]">
            Latest Job Match
          </div>
          <div className="mt-2 font-mono text-3xl font-bold text-[#0f172a] tabular-nums">
            {summary.latestScore !== null ? `${summary.latestScore}` : '—'}
            {summary.latestScore !== null && (
              <span className="text-sm font-normal text-[#64748b]">/100</span>
            )}
          </div>
          <div className="mt-1 text-xs text-[#64748b]">
            {analyses[0] ? analyses[0].job_title : 'No analyses recorded yet'}
          </div>
        </div>

        <div className="card p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#64748b]">
            Latest ATS Score
          </div>
          <div className="mt-2 font-mono text-3xl font-bold text-[#059669] tabular-nums">
            {summary.latestAtsScore !== null ? `${summary.latestAtsScore}` : '—'}
            {summary.latestAtsScore !== null && (
              <span className="text-sm font-normal text-[#64748b]">/100</span>
            )}
          </div>
          <div className="mt-1 text-xs text-[#64748b]">
            Independent parsing &amp; structure score
          </div>
        </div>

        <div className="card p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#64748b]">
            Completed Analyses
          </div>
          <div className="mt-2 font-mono text-3xl font-bold text-[#0f172a] tabular-nums">
            {summary.totalAnalyses}
          </div>
          <div className="mt-1 text-xs text-[#64748b]">
            {summary.averageScore !== null
              ? `Avg compatibility: ${summary.averageScore}/100`
              : 'Run an analysis to track progress'}
          </div>
        </div>

        <div className="card p-5">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#64748b]">
            Resumes in Library
          </div>
          <div className="mt-2 font-mono text-3xl font-bold text-[#0f172a] tabular-nums">
            {resumes.length}
          </div>
          <div className="mt-1 text-xs text-[#64748b]">
            {primaryResume ? 'Primary resume ready for matching' : 'PDF & DOCX supported'}
          </div>
        </div>
      </div>

      {/* ── Main Content Grid ────────────────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Recent Analyses */}
        <section className="card p-6 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-[#0f172a]">Recent Resume Analyses</h2>
            <Link
              href="/dashboard/history"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {analyses.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-8 text-center">
              <History className="mx-auto h-7 w-7 text-[#64748b]" />
              <p className="mt-2 text-sm font-medium text-[#0f172a]">No analyses yet</p>
              <p className="mt-1 text-xs text-[#64748b]">
                Upload a resume and compare it against a job description to see explainable scores.
              </p>
              <Link href="/dashboard/upload" className="btn btn-primary btn-sm mt-4">
                Analyze a Resume
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-[#e2e8f0]">
              {analyses.slice(0, 5).map((item) => (
                <Link
                  key={item.id}
                  href={`/dashboard/analysis/${item.id}`}
                  className="flex items-center justify-between gap-4 py-3.5 no-underline transition hover:bg-[#f8fafc]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#0f172a]">
                      {item.job_title}
                    </div>
                    <div className="mt-0.5 text-xs text-[#64748b]">
                      {item.resume_file_name || 'Resume'} ·{' '}
                      {new Date(item.created_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="badge badge-neutral font-mono">
                      ATS {item.ats_score}
                    </span>
                    <span className="badge badge-emerald font-mono">
                      Match {item.overall_score}/100
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Skill Improvement Insights & Model Info */}
        <div className="space-y-6 lg:col-span-5">
          <section className="card p-6">
            <h2 className="text-base font-bold text-[#0f172a]">Recurring Skill Gaps</h2>
            <p className="mt-1 text-xs text-[#64748b]">
              Skills most frequently missing across your analyzed target roles.
            </p>
            {summary.topMissingSkills.length === 0 ? (
              <p className="mt-4 text-xs text-[#64748b]">
                Skill insights populate automatically once you run job-targeted analyses.
              </p>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                {summary.topMissingSkills.map((item) => (
                  <span key={item.skill} className="badge badge-warning">
                    {item.skill}
                    <span className="font-mono text-[10px] opacity-75">×{item.count}</span>
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="card p-6">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#059669]" />
              <h2 className="text-base font-bold text-[#0f172a]">Active ML Scoring Model</h2>
            </div>
            {modelInfo ? (
              <div className="mt-3 space-y-2 text-xs text-[#475569]">
                <div className="flex justify-between">
                  <span>Algorithm</span>
                  <span className="font-mono font-semibold text-[#0f172a]">
                    {String(modelInfo['best_model_name'] ?? 'Unknown')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Version</span>
                  <span className="font-mono text-[#0f172a]">
                    {String(modelInfo['model_version'] ?? '')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Held-out Test ROC-AUC (Fit)</span>
                  <span className="font-mono font-semibold text-[#059669]">
                    {String(testMetrics['roc_auc_fit_vs_nofit'] ?? '—')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Validation Status</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[#059669]">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Group-split verified
                  </span>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#64748b]">
                ML model service status will appear here when connected.
              </p>
            )}
          </section>
        </div>
      </div>

      {/* ── Discovered Jobs Preview ──────────────────────────────────────── */}
      <section className="card p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0f172a]">Latest Discovered Opportunities</h2>
            <p className="mt-0.5 text-xs text-[#64748b]">
              Live postings ready for ML compatibility ranking against your resume.
            </p>
          </div>
          <Link
            href="/dashboard/matches"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline"
          >
            Open Job Discovery <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {jobs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#cbd5e1] bg-[#f8fafc] p-6 text-center text-xs text-[#64748b]">
            No synced job listings available yet. Visit Job Discovery to sync live postings.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {jobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col justify-between rounded-lg border border-[#e2e8f0] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#0f172a]">{job.title}</h3>
                    <span className="badge badge-neutral capitalize">{job.location_type}</span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-[#475569]">
                    {job.company} · {job.location}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-[#f1f5f9] pt-3">
                  <span className="text-[11px] text-[#64748b]">Source: {job.source}</span>
                  <Link
                    href={`/dashboard/upload?jobId=${job.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#059669] hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Analyze Fit
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
