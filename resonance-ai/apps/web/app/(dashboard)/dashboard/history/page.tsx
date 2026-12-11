'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  deleteAnalysisById,
  getAnalysisHistory,
  listSavedJobs,
  toggleSaveJob,
  type DiscoveredJob,
  type StoredAnalysis,
} from '@/lib/api';
import { Bookmark, ExternalLink, FileBarChart2, Trash2 } from 'lucide-react';

export default function HistoryAndSavedPage() {
  const [analyses, setAnalyses] = useState<StoredAnalysis[]>([]);
  const [savedJobs, setSavedJobs] = useState<DiscoveredJob[]>([]);
  const [tab, setTab] = useState<'analyses' | 'saved'>('analyses');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [hist, saved] = await Promise.allSettled([
          getAnalysisHistory(),
          listSavedJobs(),
        ]);
        if (!active) return;
        if (hist.status === 'fulfilled') setAnalyses(hist.value.analyses);
        if (saved.status === 'fulfilled') setSavedJobs(saved.value.jobs);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  const handleDeleteAnalysis = async (id: string) => {
    setAnalyses((prev) => prev.filter((a) => a.id !== id));
    await deleteAnalysisById(id).catch(() => {});
  };

  const handleRemoveSaved = async (jobId: string) => {
    setSavedJobs((prev) => prev.filter((j) => j.id !== jobId));
    await toggleSaveJob(jobId, false).catch(() => {});
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">
            Analysis History &amp; Saved Jobs
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Review past ML compatibility reports and bookmarked career opportunities.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#e2e8f0] bg-white p-1">
          <button
            type="button"
            onClick={() => setTab('analyses')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === 'analyses'
                ? 'bg-[#059669] text-white'
                : 'text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            Analyses ({analyses.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('saved')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === 'saved'
                ? 'bg-[#059669] text-white'
                : 'text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            Saved Jobs ({savedJobs.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl bg-[#e2e8f0]" />
      ) : tab === 'analyses' ? (
        analyses.length === 0 ? (
          <div className="card p-10 text-center">
            <FileBarChart2 className="mx-auto h-8 w-8 text-[#64748b]" />
            <h2 className="mt-3 text-base font-bold text-[#0f172a]">No analysis reports yet</h2>
            <p className="mt-1 text-sm text-[#64748b]">
              Run an analysis on your resume to save explainable compatibility reports here.
            </p>
            <Link href="/dashboard/upload" className="btn btn-primary btn-sm mt-4">
              Start Analysis
            </Link>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#e2e8f0] bg-[#f8fafc] text-xs uppercase text-[#64748b]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Target Role</th>
                    <th className="px-4 py-3 font-semibold">Resume</th>
                    <th className="px-4 py-3 font-semibold">Job Match</th>
                    <th className="px-4 py-3 font-semibold">ATS Score</th>
                    <th className="px-4 py-3 font-semibold">Missing Skills</th>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2e8f0]">
                  {analyses.map((a) => (
                    <tr key={a.id} className="hover:bg-[#f8fafc]">
                      <td className="px-4 py-3 font-semibold text-[#0f172a]">
                        <Link href={`/dashboard/analysis/${a.id}`} className="hover:text-[#059669]">
                          {a.job_title}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#475569]">
                        {a.resume_file_name || 'Resume'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="badge badge-emerald font-mono">{a.overall_score}/100</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="badge badge-neutral font-mono">{a.ats_score}/100</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64748b]">
                        {a.missing_skills.length > 0
                          ? a.missing_skills.slice(0, 3).join(', ')
                          : 'None'}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64748b]">
                        {new Date(a.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            href={`/dashboard/analysis/${a.id}`}
                            className="btn btn-secondary btn-sm"
                          >
                            View
                          </Link>
                          <button
                            type="button"
                            onClick={() => handleDeleteAnalysis(a.id)}
                            aria-label="Delete report"
                            className="rounded p-1.5 text-[#64748b] hover:bg-[#fef2f2] hover:text-[#dc2626]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : savedJobs.length === 0 ? (
        <div className="card p-10 text-center">
          <Bookmark className="mx-auto h-8 w-8 text-[#64748b]" />
          <h2 className="mt-3 text-base font-bold text-[#0f172a]">No saved jobs yet</h2>
          <p className="mt-1 text-sm text-[#64748b]">
            Bookmark opportunities in Job Discovery to keep track of roles you want to apply for.
          </p>
          <Link href="/dashboard/matches" className="btn btn-primary btn-sm mt-4">
            Browse Jobs
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {savedJobs.map((job) => (
            <div key={job.id} className="card flex flex-col justify-between p-5">
              <div>
                <h2 className="text-base font-bold text-[#0f172a]">{job.title}</h2>
                <p className="mt-1 text-xs text-[#475569]">
                  {job.company} · {job.location} ({job.location_type})
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[#f1f5f9] pt-3">
                <button
                  type="button"
                  onClick={() => handleRemoveSaved(job.id)}
                  className="btn btn-ghost btn-sm text-[#dc2626]"
                >
                  Remove
                </button>
                <div className="flex gap-2">
                  <Link href={`/dashboard/upload?jobId=${job.id}`} className="btn btn-secondary btn-sm">
                    Analyze Fit
                  </Link>
                  {job.apply_url && (
                    <a
                      href={job.apply_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      Apply <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
