'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { getAnalysisById, type StoredAnalysis } from '@/lib/api';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  MapPin,
  Printer,
  ShieldAlert,
  XCircle,
} from 'lucide-react';

function ScoreCircle({
  score,
  label,
  sublabel,
  accent = '#059669',
}: {
  score: number;
  label: string;
  sublabel: string;
  accent?: string;
}) {
  const size = 120;
  const r = 48;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, score / 100));

  return (
    <div className="flex items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`${label}: ${score} out of 100`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={10} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={accent}
          strokeWidth={10}
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <text
          x={size / 2}
          y={size / 2 + 2}
          textAnchor="middle"
          dominantBaseline="middle"
          className="font-mono"
          fontSize="24"
          fontWeight="700"
          fill="#0f172a"
        >
          {Math.round(score)}
        </text>
        <text
          x={size / 2}
          y={size / 2 + 20}
          textAnchor="middle"
          fontSize="10"
          fill="#64748b"
        >
          / 100
        </text>
      </svg>
      <div>
        <div className="text-xs font-semibold uppercase tracking-wider text-[#64748b]">
          {label}
        </div>
        <div className="mt-1 text-sm font-semibold text-[#0f172a]">{sublabel}</div>
      </div>
    </div>
  );
}

export default function AnalysisResultsPage() {
  const params = useParams<{ id: string }>();
  const analysisId = params.id;
  const [analysis, setAnalysis] = useState<StoredAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { analysis: data } = await getAnalysisById(analysisId);
        if (active) setAnalysis(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load analysis report.');
      } finally {
        if (active) setLoading(false);
      }
    }
    if (analysisId) void load();
    return () => {
      active = false;
    };
  }, [analysisId]);

  const handleDownloadJson = () => {
    if (!analysis) return;
    const blob = new Blob([JSON.stringify(analysis, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resume-analysis-${analysis.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-[#e2e8f0]" />
        <div className="h-48 animate-pulse rounded-xl bg-[#e2e8f0]" />
      </div>
    );
  }

  if (error || !analysis) {
    return (
      <div className="card p-8 text-center">
        <h2 className="text-lg font-bold text-[#0f172a]">Analysis Report Unavailable</h2>
        <p className="mt-2 text-sm text-[#64748b]">{error ?? 'Report not found.'}</p>
        <Link href="/dashboard/upload" className="btn btn-primary mt-4">
          Run New Analysis
        </Link>
      </div>
    );
  }

  const contributions = analysis.explanation?.feature_contributions ?? [];
  const ats = analysis.ats_details;
  const modelInfo = analysis.explanation?.model_info ?? {};
  const parsedResume = analysis.explanation?.parsed_resume ?? {};
  const candidateProfile = analysis.explanation?.candidate_profile;
  const recommendedRoles = analysis.explanation?.recommended_roles ?? [];
  const matchedJobsPreview = analysis.explanation?.matched_jobs_preview ?? [];
  const prefMatched = analysis.explanation?.preferred_matching_skills ?? [];
  const prefMissing = analysis.explanation?.preferred_missing_skills ?? [];

  const candidateDisplayName =
    candidateProfile?.name ||
    String(parsedResume['name'] || parsedResume['full_name'] || '');

  const matchLabel =
    analysis.overall_score >= 75
      ? 'Strong Alignment'
      : analysis.overall_score >= 50
        ? 'Moderate Alignment'
        : 'Needs Targeted Improvements';

  const atsLabel =
    analysis.ats_score >= 85
      ? 'ATS Ready'
      : analysis.ats_score >= 65
        ? 'Minor Parsing Risks'
        : 'Formatting Fixes Needed';

  return (
    <div className="space-y-6">
      {/* ── Top Action Header ────────────────────────────────────────────── */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link
            href="/dashboard/history"
            className="no-print inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748b] hover:text-[#0f172a]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to History
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0f172a]">
            {analysis.job_title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748b]">
            {candidateDisplayName && (
              <>
                <span className="font-semibold text-[#0f172a]">{candidateDisplayName}</span>
                <span>·</span>
              </>
            )}
            {candidateProfile?.detected_experience_level && (
              <span className="badge badge-emerald py-0 text-[10px]">
                {candidateProfile.detected_experience_level}
              </span>
            )}
            {(candidateProfile?.career_domains ?? []).map((d) => (
              <span key={d.domain} className="badge badge-info py-0 text-[10px]">
                {d.domain}
              </span>
            ))}
            <span>
              Resume: <span className="font-semibold text-[#0f172a]">{analysis.resume_file_name || 'Uploaded Resume'}</span>
            </span>
            <span>·</span>
            <span>Evaluated {new Date(analysis.created_at).toLocaleString()}</span>
            <span>·</span>
            <span>
              Model <span className="font-mono">{String(modelInfo.model_name || analysis.model_version)}</span>
            </span>
          </div>
        </div>

        <div className="no-print flex flex-wrap gap-2">
          <button type="button" onClick={handleDownloadJson} className="btn btn-secondary btn-sm">
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          <button type="button" onClick={() => window.print()} className="btn btn-primary btn-sm">
            <Printer className="h-3.5 w-3.5" />
            Print / PDF Report
          </button>
        </div>
      </div>

      {/* ── Primary Score Cards (ML Compatibility vs Separate ATS) ───────── */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card p-6">
          <ScoreCircle
            score={analysis.overall_score}
            label="Overall Job Match (ML)"
            sublabel={matchLabel}
            accent="#059669"
          />
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#e2e8f0] pt-4 text-xs">
            {[
              { label: 'Skill Match', val: analysis.skill_match_score },
              { label: 'Experience Match', val: analysis.experience_match_score },
              { label: 'Project Relevance', val: analysis.project_relevance_score },
              { label: 'Education Match', val: analysis.education_match_score },
            ].map((sub) => (
              <div key={sub.label}>
                <div className="mb-1 flex justify-between font-medium">
                  <span className="text-[#475569]">{sub.label}</span>
                  <span className="font-mono font-bold text-[#0f172a]">{Math.round(sub.val)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                  <div
                    className="h-full rounded-full bg-[#059669]"
                    style={{ width: `${Math.min(100, sub.val)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-6">
          <ScoreCircle
            score={analysis.ats_score}
            label="ATS Compatibility (Separate)"
            sublabel={atsLabel}
            accent={analysis.ats_score >= 80 ? '#059669' : '#d97706'}
          />
          <div className="mt-5 space-y-2 border-t border-[#e2e8f0] pt-4 text-xs text-[#475569]">
            <div className="flex justify-between">
              <span>Semantic Similarity (Sentence Transformers)</span>
              <span className="font-mono font-bold text-[#0f172a]">
                {Math.round(analysis.semantic_similarity * 100)}%
              </span>
            </div>
            <div className="flex justify-between">
              <span>Job Keyword Alignment</span>
              <span className="font-mono font-bold text-[#0f172a]">
                {ats?.keyword_alignment_pct ?? 0}%
              </span>
            </div>
            <div className="flex justify-between">
              <span>Detected Standard Sections</span>
              <span className="font-mono text-[#0f172a]">
                {ats?.detected_sections?.length ?? 0}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Analytical disclaimer */}
      <div className="rounded-lg border border-[#e2e8f0] bg-[#f1f5f9] px-4 py-2.5 text-xs text-[#475569]">
        {analysis.explanation?.disclaimer ??
          'Scores are computed by a supervised ML model and ATS parser heuristics for guidance and do not guarantee hiring or interview outcomes.'}
      </div>

      {/* ── SECOND SECTION: Recommended Job Roles (when auto-profiled) ──── */}
      {recommendedRoles.length > 0 && (
        <section className="card p-6">
          <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-bold text-[#0f172a]">
                Recommended Job Roles &amp; Career Categories
              </h2>
              <p className="mt-0.5 text-xs text-[#64748b]">
                Matched automatically from your extracted technical profile and qualifications.
              </p>
            </div>
            <Link href="/dashboard/matches" className="text-xs font-semibold text-[#059669] hover:underline">
              Explore All Jobs
            </Link>
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {recommendedRoles.map((role) => (
              <div key={role.role_title} className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">
                      {role.domain}
                    </div>
                    <div className="text-sm font-bold text-[#0f172a]">{role.role_title}</div>
                  </div>
                  <span
                    className={`badge py-0 text-[10px] ${
                      role.match_tier === 'Strong Match'
                        ? 'badge-emerald'
                        : role.match_tier === 'Potential Match'
                          ? 'badge-warning'
                          : 'badge-neutral'
                    }`}
                  >
                    {Math.round(role.match_score)}/100 · {role.match_tier}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#475569]">{role.why_qualified}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── THIRD SECTION: Available Matched Job Listings ────────────────── */}
      {matchedJobsPreview.length > 0 && (
        <section className="card p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-[#0f172a]">
                <Briefcase className="h-4 w-4 text-[#059669]" />
                Available Job Listings Matched to This Resume
              </h2>
              <p className="mt-0.5 text-xs text-[#64748b]">
                Real openings scored by the trained ML pipeline.
              </p>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {matchedJobsPreview.slice(0, 6).map((job) => (
              <div key={job.id} className="flex flex-col justify-between rounded-lg border border-[#e2e8f0] p-4 text-xs">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm text-[#0f172a]">{job.title}</div>
                    {job.ml_score && (
                      <span className="badge badge-emerald font-mono shrink-0">
                        {Math.round(job.ml_score.overall_score)}/100
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[#475569]">
                    <span className="inline-flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5 text-[#64748b]" />
                      {job.company}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-[#64748b]" />
                      {job.location}
                    </span>
                  </div>
                  {job.ml_score && (
                    <div className="mt-2 text-[11px] text-[#64748b]">
                      {job.ml_score.matching_skills.length > 0 && (
                        <span>Matched: {job.ml_score.matching_skills.slice(0, 4).join(', ')}</span>
                      )}
                      {job.ml_score.missing_skills.length > 0 && (
                        <span className="ml-2 text-[#991b1b]">
                          Missing: {job.ml_score.missing_skills.slice(0, 3).join(', ')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {job.apply_url && (
                  <div className="mt-3 border-t border-[#f1f5f9] pt-2.5 text-right">
                    <a
                      href={job.apply_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#059669] hover:underline"
                    >
                      Apply Now <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Skills Breakdown ─────────────────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card p-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[#0f172a]">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
            Matching Skills ({analysis.matching_skills.length})
          </h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {analysis.matching_skills.length > 0 ? (
              analysis.matching_skills.map((s) => (
                <span key={s} className="badge badge-emerald">{s}</span>
              ))
            ) : (
              <span className="text-xs text-[#64748b]">No direct required skills matched.</span>
            )}
          </div>
          {prefMatched.length > 0 && (
            <div className="mt-4 border-t border-[#e2e8f0] pt-3">
              <div className="mb-1.5 text-[11px] font-semibold uppercase text-[#64748b]">
                Preferred Skills Matched
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prefMatched.map((s) => (
                  <span key={s} className="badge badge-info">{s}</span>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="card p-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[#0f172a]">
            <XCircle className="h-4 w-4 text-[#dc2626]" />
            Missing Required Skills ({analysis.missing_skills.length})
          </h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {analysis.missing_skills.length > 0 ? (
              analysis.missing_skills.map((s) => (
                <span key={s} className="badge badge-error">{s}</span>
              ))
            ) : (
              <span className="text-xs text-[#059669]">All identified required skills are present.</span>
            )}
          </div>
          {prefMissing.length > 0 && (
            <div className="mt-4 border-t border-[#e2e8f0] pt-3">
              <div className="mb-1.5 text-[11px] font-semibold uppercase text-[#64748b]">
                Preferred / Nice-to-Have Missing
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prefMissing.map((s) => (
                  <span key={s} className="badge badge-neutral">{s}</span>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="card p-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[#0f172a]">
            <AlertTriangle className="h-4 w-4 text-[#d97706]" />
            Adjacent / Transferable Signals ({analysis.partial_skills.length})
          </h2>
          <p className="mt-1 text-xs text-[#64748b]">
            Required skills where your resume shows related ecosystem tools (counted as partial evidence only).
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {analysis.partial_skills.length > 0 ? (
              analysis.partial_skills.map((s) => (
                <span key={s} className="badge badge-warning">{s}</span>
              ))
            ) : (
              <span className="text-xs text-[#64748b]">No partial cluster overlaps detected.</span>
            )}
          </div>
        </section>
      </div>

      {/* ── Explainable ML Feature Contributions ─────────────────────────── */}
      <section className="card p-6">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-bold text-[#0f172a]">
              Why You Received This Score (ML Feature Attribution)
            </h2>
            <p className="mt-0.5 text-xs text-[#64748b]">
              Each engineered signal fed into the trained {String(modelInfo.model_name || 'ML')} model and its impact relative to the training baseline.
            </p>
          </div>
          <span className="badge badge-neutral font-mono">
            {contributions.length} Features
          </span>
        </div>

        <div className="mt-5 space-y-3">
          {contributions.map((fc) => {
            const pct = Math.round(fc.value * 100);
            const barColor =
              fc.direction === 'positive'
                ? '#059669'
                : fc.direction === 'negative'
                  ? '#dc2626'
                  : '#64748b';
            return (
              <div key={fc.feature} className="rounded-lg border border-[#e2e8f0] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0f172a]">{fc.label}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-semibold text-[#0f172a]">{pct}%</span>
                    <span
                      className={`badge font-mono text-[11px] ${
                        fc.direction === 'positive'
                          ? 'badge-emerald'
                          : fc.direction === 'negative'
                            ? 'badge-error'
                            : 'badge-neutral'
                      }`}
                    >
                      {fc.impact >= 0 ? `+${fc.impact}` : fc.impact} impact
                    </span>
                  </div>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${pct}%`, backgroundColor: barColor }}
                  />
                </div>
                <p className="mt-1.5 text-xs text-[#475569]">{fc.explanation}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── ATS Audit & Recommendations ──────────────────────────────────── */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="card p-6 lg:col-span-7">
          <h2 className="flex items-center gap-2 text-base font-bold text-[#0f172a]">
            <FileCheck2 className="h-4 w-4 text-[#059669]" />
            ATS Compatibility Breakdown
          </h2>
          <p className="mt-1 text-xs text-[#64748b]">{ats?.disclaimer}</p>

          <div className="mt-4 space-y-2.5">
            {(ats?.checks ?? []).map((chk) => (
              <div
                key={chk.name}
                className="flex items-start justify-between gap-4 rounded-lg border border-[#e2e8f0] p-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#0f172a]">{chk.name}</span>
                    <span
                      className={`badge py-0 text-[10px] uppercase ${
                        chk.status === 'pass'
                          ? 'badge-emerald'
                          : chk.status === 'warn'
                            ? 'badge-warning'
                            : 'badge-error'
                      }`}
                    >
                      {chk.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#475569]">{chk.detail}</p>
                </div>
                <span className="shrink-0 font-mono text-xs font-bold text-[#0f172a]">
                  {chk.score}/{chk.max_score}
                </span>
              </div>
            ))}
          </div>

          {ats?.formatting_issues && ats.formatting_issues.length > 0 && (
            <div className="mt-4 rounded-lg border border-[#fde68a] bg-[#fffbeb] p-3.5 text-xs text-[#92400e]">
              <div className="mb-1 flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-3.5 w-3.5" />
                Detected Formatting Risks
              </div>
              <ul className="list-disc space-y-1 pl-4">
                {ats.formatting_issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="card space-y-5 p-6 lg:col-span-5">
          <div>
            <h2 className="text-base font-bold text-[#0f172a]">Improvement Recommendations</h2>
            <ul className="mt-3 space-y-2.5">
              {analysis.recommendations.map((rec, idx) => (
                <li
                  key={idx}
                  className="flex gap-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs leading-relaxed text-[#0f172a]"
                >
                  <span className="font-mono font-bold text-[#059669]">0{idx + 1}</span>
                  <span>{rec}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="border-t border-[#e2e8f0] pt-4 text-xs text-[#475569]">
            <div className="mb-2 font-bold text-[#0f172a]">Parsed Candidate Profile</div>
            <div className="space-y-1">
              <div>
                Name:{' '}
                <span className="font-medium text-[#0f172a]">
                  {String(parsedResume['name'] || parsedResume['full_name'] || 'Not detected')}
                </span>
              </div>
              <div>
                Email:{' '}
                <span className="font-medium text-[#0f172a]">
                  {String(parsedResume['email'] || 'Not detected')}
                </span>
              </div>
              <div>
                Total Experience:{' '}
                <span className="font-mono font-medium text-[#0f172a]">
                  {String(parsedResume['total_experience'] ?? 0)} years
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
