'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  analyzeResumeWithML,
  listDiscoveredJobs,
  listResumes,
  matchJobsWithML,
  syncPublicJobsNow,
  toggleSaveJob,
  type DiscoveredJob,
  type JobMLScore,
  type ResumeAsset,
} from '@/lib/api';
import {
  Bookmark,
  Briefcase,
  Building2,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';

export default function JobDiscoveryPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<DiscoveredJob[]>([]);
  const [resumes, setResumes] = useState<ResumeAsset[]>([]);
  const [selectedResumeId, setSelectedResumeId] = useState<string>('');
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [scoresByJob, setScoresByJob] = useState<Record<string, JobMLScore>>({});
  const [sources, setSources] = useState<string[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [locationType, setLocationType] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('');
  const [skillFilter, setSkillFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [isScoring, setIsScoring] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [analyzingJobId, setAnalyzingJobId] = useState<string | null>(null);
  const [activeJobDetail, setActiveJobDetail] = useState<DiscoveredJob | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadJobsAndResumes = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [jobRes, resRes] = await Promise.all([
        listDiscoveredJobs({
          q: q.trim() || undefined,
          location: locationFilter.trim() || undefined,
          locationType: locationType || undefined,
          experienceLevel: experienceLevel || undefined,
          skill: skillFilter.trim() || undefined,
          limit: 40,
        }),
        listResumes(),
      ]);

      setJobs(jobRes.jobs);
      setSavedIds(new Set(jobRes.savedJobIds));
      setSources(jobRes.sources);
      setLastUpdated(jobRes.lastUpdated);

      const readyResumes = resRes.resumes.filter((r) => r.status === 'ready');
      setResumes(readyResumes);
      const primary = readyResumes.find((r) => r.is_primary) ?? readyResumes[0];
      if (primary) {
        setSelectedResumeId((cur) => cur || primary.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load job listings.');
    } finally {
      setLoading(false);
    }
  }, [q, locationFilter, locationType, experienceLevel, skillFilter]);

  useEffect(() => {
    void loadJobsAndResumes();
  }, [loadJobsAndResumes]);

  const handleScoreAll = async () => {
    if (!selectedResumeId || jobs.length === 0) return;
    setIsScoring(true);
    setErrorMsg(null);
    try {
      const { matches } = await matchJobsWithML({
        resumeId: selectedResumeId,
        jobIds: jobs.slice(0, 30).map((j) => j.id),
      });
      const map: Record<string, JobMLScore> = {};
      for (const m of matches) {
        map[m.job_id] = m;
      }
      setScoresByJob(map);
      // Re-order displayed jobs by ML compatibility score descending
      setJobs((prev) =>
        [...prev].sort(
          (a, b) => (map[b.id]?.overall_score ?? -1) - (map[a.id]?.overall_score ?? -1),
        ),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ML job matching failed.');
    } finally {
      setIsScoring(false);
    }
  };

  const handleSyncJobs = async () => {
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      await syncPublicJobsNow();
      await loadJobsAndResumes();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync jobs.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleToggleSave = async (jobId: string) => {
    const currentlySaved = savedIds.has(jobId);
    setSavedIds((prev) => {
      const next = new Set(prev);
      currentlySaved ? next.delete(jobId) : next.add(jobId);
      return next;
    });
    try {
      await toggleSaveJob(jobId, !currentlySaved);
    } catch {
      // Revert on failure
      setSavedIds((prev) => {
        const next = new Set(prev);
        currentlySaved ? next.add(jobId) : next.delete(jobId);
        return next;
      });
    }
  };

  const handleDeepAnalyzeJob = async (job: DiscoveredJob) => {
    if (!selectedResumeId) {
      router.push(`/dashboard/upload?jobId=${job.id}`);
      return;
    }
    setAnalyzingJobId(job.id);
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
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed.');
      setAnalyzingJobId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0f172a]">
            Job Discovery &amp; ML Matching
          </h1>
          <p className="mt-1 text-xs text-[#64748b]">
            {sources.length > 0 ? `Sources: ${sources.join(', ')}` : 'Official job feeds'}
            {lastUpdated ? ` · Last updated ${new Date(lastUpdated).toLocaleString()}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSyncJobs}
            disabled={isSyncing}
            className="btn btn-secondary btn-sm"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            Refresh Listings
          </button>

          {resumes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select resume for ML scoring"
                className="select w-48 max-w-full truncate py-1.5 text-xs"
                value={selectedResumeId}
                onChange={(e) => setSelectedResumeId(e.target.value)}
              >
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.file_name}
                    {r.is_primary ? ' (Primary)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleScoreAll}
                disabled={isScoring || !selectedResumeId || jobs.length === 0}
                className="btn btn-primary btn-sm"
              >
                {isScoring ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Scoring…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    Rank with ML Model
                  </>
                )}
              </button>
            </div>
          ) : (
            <Link href="/dashboard/upload" className="btn btn-primary btn-sm">
              Upload Resume to Score Jobs
            </Link>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm text-[#991b1b]">
          {errorMsg}
        </div>
      )}

      {/* ── Search & Filters Bar ─────────────────────────────────────────── */}
      <div className="card p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
            <input
              type="text"
              className="input pl-9"
              style={{ paddingLeft: '2.25rem' }}
              placeholder="Search title, company, or keywords…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <input
            type="text"
            className="input"
            placeholder="Location (e.g. Remote, US, DE)"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
          />
          <select
            aria-label="Work type filter"
            className="select"
            value={locationType}
            onChange={(e) => setLocationType(e.target.value)}
          >
            <option value="">All Work Models</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
          <select
            aria-label="Experience level filter"
            className="select"
            value={experienceLevel}
            onChange={(e) => setExperienceLevel(e.target.value)}
          >
            <option value="">All Experience Levels</option>
            <option value="entry">Entry / Junior</option>
            <option value="mid">Mid-Level</option>
            <option value="senior">Senior</option>
            <option value="lead">Lead / Principal</option>
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="text"
            className="input max-w-xs"
            placeholder="Filter by skill (e.g. Python, React, Docker)"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
          />
          <span className="ml-auto text-xs text-[#64748b]">
            Showing <span className="font-mono font-semibold text-[#0f172a]">{jobs.length}</span> active roles
          </span>
        </div>
      </div>

      {/* ── Jobs Grid ────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-52 animate-pulse rounded-xl bg-[#e2e8f0]" />
          ))}
        </div>
      ) : jobs.length === 0 ? (
        <div className="card p-12 text-center">
          <Briefcase className="mx-auto h-9 w-9 text-[#64748b]" />
          <h2 className="mt-3 text-base font-bold text-[#0f172a]">No matching jobs found</h2>
          <p className="mt-1 text-sm text-[#64748b]">
            Try clearing one or more filters or clicking Refresh Listings to fetch active openings.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {jobs.map((job) => {
            const ml = scoresByJob[job.id];
            const isSaved = savedIds.has(job.id);
            return (
              <article key={job.id} className="card-interactive flex flex-col justify-between p-5">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-[#0f172a]">{job.title}</h2>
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

                    <div className="flex shrink-0 items-center gap-2">
                      {ml && (
                        <span
                          className={`badge font-mono ${
                            ml.match_tier === 'Strong Match'
                              ? 'badge-emerald'
                              : ml.match_tier === 'Weak Match'
                                ? 'badge-neutral'
                                : 'badge-warning'
                          }`}
                        >
                          {Math.round(ml.overall_score)}/100 {ml.match_tier ? `· ${ml.match_tier}` : 'Match'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleSave(job.id)}
                        aria-label={isSaved ? 'Remove bookmark' : 'Save job'}
                        className={`rounded-md border p-1.5 transition ${
                          isSaved
                            ? 'border-[#a7f3d0] bg-[#ecfdf5] text-[#059669]'
                            : 'border-[#e2e8f0] text-[#64748b] hover:text-[#0f172a]'
                        }`}
                      >
                        <Bookmark className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Metadata badges */}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <span className="badge badge-neutral capitalize">{job.location_type}</span>
                    {job.experience_level && (
                      <span className="badge badge-neutral capitalize">
                        {job.experience_level} level
                      </span>
                    )}
                    <span className="badge badge-neutral">Source: {job.source}</span>
                    {ml && (
                      <span className="badge badge-info font-mono">
                        ATS KW {ml.keyword_alignment_pct}%
                      </span>
                    )}
                  </div>

                  {/* ML Skill Match Preview OR Job Extracted Skills */}
                  {ml ? (
                    <div className="mt-3.5 space-y-2 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs">
                      <div className="font-medium text-[#475569]">{ml.experience_compatibility}</div>
                      {ml.matching_skills.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-semibold text-[#065f46]">Matched:</span>
                          {ml.matching_skills.slice(0, 5).map((s) => (
                            <span key={s} className="badge badge-emerald py-0 text-[10px]">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                      {ml.missing_skills.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="font-semibold text-[#991b1b]">Missing:</span>
                          {ml.missing_skills.slice(0, 5).map((s) => (
                            <span key={s} className="badge badge-error py-0 text-[10px]">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    job.skills_required &&
                    job.skills_required.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1">
                        {job.skills_required.slice(0, 6).map((s) => (
                          <span key={s} className="badge badge-neutral text-[11px]">
                            {s}
                          </span>
                        ))}
                      </div>
                    )
                  )}
                </div>

                {/* Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#f1f5f9] pt-3">
                  <button
                    type="button"
                    onClick={() => setActiveJobDetail(job)}
                    className="btn btn-ghost btn-sm"
                  >
                    View Description
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDeepAnalyzeJob(job)}
                      disabled={analyzingJobId === job.id}
                      className="btn btn-secondary btn-sm"
                    >
                      {analyzingJobId === job.id ? (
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

      {/* ── Job Description Detail Modal ─────────────────────────────────── */}
      {activeJobDetail && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="card max-h-[85vh] w-full max-w-2xl overflow-y-auto p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#e2e8f0] pb-4">
              <div>
                <h2 className="text-lg font-bold text-[#0f172a]">{activeJobDetail.title}</h2>
                <p className="mt-0.5 text-xs text-[#475569]">
                  {activeJobDetail.company} · {activeJobDetail.location} · Source:{' '}
                  {activeJobDetail.source}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveJobDetail(null)}
                aria-label="Close job description"
                className="rounded-md p-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-[#334155]">
              {activeJobDetail.description}
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-[#e2e8f0] pt-4">
              <button
                type="button"
                onClick={() => setActiveJobDetail(null)}
                className="btn btn-secondary btn-sm"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const j = activeJobDetail;
                  setActiveJobDetail(null);
                  void handleDeepAnalyzeJob(j);
                }}
                className="btn btn-primary btn-sm"
              >
                Compare Resume Against Role
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
