'use client';

import { use, useEffect, useState } from 'react';
import { Spinner } from '@/components/ui/Spinner';
import { getInterviewReport, type InterviewReport, type InterviewSession } from '@/lib/api';
import Link from 'next/link';

// ── Shared UI ────────────────────────────────────────────────────────────────
function ScoreRing({ score, size = 160, className = '' }: { score: number; size?: number, className?: string }) {
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setAnimated(true), 100);
    return () => clearTimeout(t);
  }, []);

  const strokeWidth = Math.max(4, size * 0.08);
  const radius = size / 2 - strokeWidth;
  const circumference = 2 * Math.PI * radius;
  const progress = animated ? Math.min(score / 10, 1) : 0;
  const offset = circumference - progress * circumference;
  
  const isExcellent = score >= 8;
  const isGood = score >= 6;
  const color = isExcellent ? '#10b981' : isGood ? '#a78bfa' : '#f59e0b';
  const glow = isExcellent ? 'rgba(16,185,129,0.3)' : isGood ? 'rgba(167,139,250,0.3)' : 'rgba(245,158,11,0.3)';

  return (
    <div className={`relative flex items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)', filter: `drop-shadow(0 0 12px ${glow})` }} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={strokeWidth} />
        <circle
          cx={size / 2} cy={size / 2} r={radius}
          fill="none" stroke={color} strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 1.5s cubic-bezier(0.1, 1, 0.2, 1), stroke 0.3s' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span style={{ fontSize: size * 0.28, fontWeight: 800, color: '#fff', lineHeight: 1, letterSpacing: '-0.02em' }}>
          {score.toFixed(1)}
        </span>
        <span style={{ fontSize: size * 0.1, color: 'var(--color-text-muted)', fontWeight: 600, letterSpacing: '0.05em', marginTop: 2 }}>
          OUT OF 10
        </span>
      </div>
    </div>
  );
}

function ScoreBar({ label, value }: { label: string; value: number }) {
  const [animated, setAnimated] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setAnimated(true), 300);
    return () => clearTimeout(t);
  }, []);

  const pct = animated ? (Math.min(value / 10, 1) * 100) : 0;
  const isExcellent = value >= 8;
  const isGood = value >= 6;
  const color = isExcellent ? 'bg-emerald-500' : isGood ? 'bg-accent-electric' : 'bg-warning';
  const shadow = isExcellent ? 'shadow-[0_0_10px_rgba(16,185,129,0.5)]' : isGood ? 'shadow-[0_0_10px_rgba(167,139,250,0.5)]' : 'shadow-[0_0_10px_rgba(245,158,11,0.5)]';

  return (
    <div className="group">
      <div className="flex justify-between items-baseline mb-2">
        <span className="text-sm font-medium text-text-secondary transition-colors group-hover:text-white">
          {label}
        </span>
        <span className="text-sm font-bold text-white">{value.toFixed(1)}</span>
      </div>
      <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-1000 ease-out ${color} ${shadow}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

// ── Q&A List ─────────────────────────────────────────────────────────────
type QAEntry = InterviewReport['questionBreakdown'][number];

function QuestionAnalysisCard({ entry, index }: { entry: QAEntry; index: number }) {
  const isExcellent = entry.aiScore >= 8;
  const isGood = entry.aiScore >= 6;
  const badgeColor = isExcellent ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 
                     isGood ? 'bg-violet-500/10 text-violet-400 border-violet-500/20' : 
                     'bg-amber-500/10 text-amber-400 border-amber-500/20';

  return (
    <div className="glass-card rounded-2xl border border-white/10 overflow-hidden flex flex-col">
      <div className="p-6 border-b border-white/5 bg-white/[0.02] flex items-start gap-4">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold shrink-0 border ${badgeColor}`}>
          Q{index + 1}
        </div>
        <div className="flex-1">
          <div className="flex items-center justify-between gap-4 mb-2">
            <h4 className="text-lg font-bold text-white leading-tight">{entry.question}</h4>
            <div className={`px-3 py-1 rounded-lg border font-bold text-sm ${badgeColor}`}>
              {entry.aiScore.toFixed(1)}/10
            </div>
          </div>
        </div>
      </div>
      
      <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 bg-[#0a0a0f]">
        <div className="space-y-4">
          <div>
            <h5 className="text-xs font-bold uppercase tracking-widest text-text-muted mb-2 flex items-center gap-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              Candidate Response
            </h5>
            <div className="text-sm text-text-primary bg-black/40 border border-white/5 rounded-xl p-4 font-mono leading-relaxed min-h-[100px]">
              {entry.userAnswer || <em className="text-text-muted">No answer recorded.</em>}
            </div>
          </div>
          <div>
            <h5 className="text-xs font-bold uppercase tracking-widest text-accent-electric mb-2 flex items-center gap-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              Ideal Approach
            </h5>
            <p className="text-sm text-accent-electric/90 bg-accent-primary/5 border border-accent-primary/20 p-4 rounded-xl leading-relaxed">
              {entry.idealAnswer}
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <h5 className="text-xs font-bold uppercase tracking-widest text-text-muted mb-2 flex items-center gap-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              AI Analysis
            </h5>
            <p className="text-sm text-text-secondary leading-relaxed bg-black/40 border border-white/5 p-4 rounded-xl">
              {entry.feedback}
            </p>
          </div>
          {entry.suggestedImprovement && (
            <div>
              <h5 className="text-xs font-bold uppercase tracking-widest text-warning mb-2 flex items-center gap-2">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
                Actionable Improvement
              </h5>
              <p className="text-sm text-warning/90 bg-warning/10 border border-warning/20 p-4 rounded-xl leading-relaxed">
                {entry.suggestedImprovement}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Recommendation Badge ──────────────────────────────────────────────────────
function RecommendationBadge({ rec }: { rec: InterviewReport['recommendation'] }) {
  const isHire = rec === 'Hire';
  const isBorder = rec === 'Borderline';
  
  const color = isHire ? 'text-emerald-400' : isBorder ? 'text-amber-400' : 'text-error';
  const bg = isHire ? 'bg-emerald-500/10 border-emerald-500/30' : isBorder ? 'bg-amber-500/10 border-amber-500/30' : 'bg-error/10 border-error/30';
  const icon = isHire ? (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
  ) : isBorder ? (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
  ) : (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
  );

  return (
    <div className={`inline-flex items-center gap-3 px-6 py-3 rounded-xl border backdrop-blur-md shadow-lg ${bg} ${color}`}>
      {icon}
      <span className="font-bold tracking-wide uppercase text-sm">{rec}</span>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function ReportPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);

  const [report, setReport] = useState<InterviewReport | null>(null);
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;

    getInterviewReport(sessionId)
      .then(result => {
        if ('status' in result && result.status !== 'completed') {
          setError(`Report is currently processing (status: ${result.status}). Please check back shortly.`);
          return;
        }
        const s = result as InterviewSession;
        setSession(s);
        if (s.report) {
          setReport(s.report);
        } else {
          setError('Report data could not be parsed.');
        }
      })
      .catch(err => {
        setError(err instanceof Error ? err.message : 'Failed to load report.');
      })
      .finally(() => setIsLoading(false));
  }, [sessionId]);

  if (isLoading) {
    return (
      <div className="min-h-[calc(100vh-80px)] flex flex-col items-center justify-center animate-fade-in">
        <Spinner size={64} />
        <p className="mt-8 text-text-secondary font-medium tracking-wide uppercase text-sm">Synthesizing Evaluation...</p>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="min-h-[calc(100vh-80px)] flex items-center justify-center px-6">
        <div className="max-w-md w-full glass-card p-10 text-center border-error/20 relative overflow-hidden rounded-2xl shadow-2xl">
          <div className="absolute top-0 left-0 w-full h-1.5 bg-error" />
          <svg className="w-16 h-16 text-error/80 mx-auto mb-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <h2 className="text-2xl font-bold mb-3 text-white">Report Unavailable</h2>
          <p className="text-error/80 mb-10 text-sm">{error ?? 'Report not found.'}</p>
          <Link href="/dashboard/upload" className="btn btn-primary w-full h-12 shadow-[0_0_20px_rgba(239,68,68,0.2)]">
            Return to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const scoreCategories = [
    { label: 'Technical Accuracy', value: report.technicalAccuracy },
    { label: 'Problem Solving',    value: report.problemSolving },
    { label: 'Communication',      value: report.communication },
    { label: 'Completeness',       value: report.completeness },
    { label: 'Clarity',            value: report.clarity },
  ];

  const formattedDate = session?.completed_at
    ? new Date(session.completed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : 'Just now';

  const durationSec = session?.duration_seconds ?? 0;
  const durationMin = Math.floor(durationSec / 60);

  return (
    <div className="max-w-7xl mx-auto pb-32 font-sans animate-fade-in px-6 pt-10">
      
      {/* Top Navigation */}
      <div className="flex items-center justify-between mb-10">
        <Link href="/dashboard/interview" className="inline-flex items-center gap-2 text-sm font-medium text-text-secondary hover:text-white transition-colors bg-white/5 px-4 py-2 rounded-lg border border-white/10 hover:bg-white/10">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
          Exit Report
        </Link>
        <div className="text-xs font-mono font-bold text-text-muted uppercase tracking-widest bg-black/40 px-4 py-2 rounded-lg border border-white/5">
          Session #{sessionId.split('-')[0]}
        </div>
      </div>

      {/* Hero Section */}
      <div className="glass-card p-10 lg:p-16 rounded-[2rem] relative overflow-hidden mb-12 shadow-2xl">
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-accent-primary opacity-10 blur-[100px] rounded-full translate-x-1/3 -translate-y-1/3 pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-teal-500 opacity-10 blur-[100px] rounded-full -translate-x-1/3 translate-y-1/3 pointer-events-none" />
        
        <div className="relative z-10 flex flex-col lg:flex-row gap-16 items-center justify-between">
          <div className="flex-1 text-center lg:text-left space-y-8">
            <div>
              <div className="inline-flex items-center gap-2 text-text-muted text-xs font-bold tracking-widest uppercase mb-4">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                {formattedDate} &bull; {durationMin} min elapsed
              </div>
              <h1 className="text-5xl lg:text-6xl font-extrabold text-white mb-6 tracking-tight">
                Interview <span className="text-transparent bg-clip-text bg-gradient-to-r from-accent-electric to-teal-soft">Evaluation</span>
              </h1>
            </div>
            <RecommendationBadge rec={report.recommendation} />
          </div>

          <div className="shrink-0 relative">
            <div className="absolute inset-0 bg-accent-primary/20 blur-[80px] rounded-full" />
            <ScoreRing score={report.overallScore} size={240} className="relative z-10" />
          </div>
        </div>
      </div>

      {/* Grid Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-8 mb-16">
        
        {/* Score Breakdown */}
        <div className="xl:col-span-1 glass-card p-8 lg:p-10 rounded-3xl relative overflow-hidden">
          <h3 className="text-lg font-bold text-white mb-8 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-teal-500/10 flex items-center justify-center text-teal-400">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20V10M18 20V4M6 20v-4"/></svg>
            </div>
            Skill Radar
          </h3>
          <div className="space-y-6">
            {scoreCategories.map(({ label, value }) => (
              <ScoreBar key={label} label={label} value={value} />
            ))}
          </div>
        </div>

        {/* Strengths & Weaknesses */}
        <div className="xl:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="glass-card p-8 lg:p-10 rounded-3xl relative overflow-hidden border-t-4 border-t-emerald-500">
            <h3 className="text-lg font-bold text-white mb-6 flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-400">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
              </div>
              Key Strengths
            </h3>
            <ul className="space-y-4">
              {report.strengths.map((s, i) => (
                <li key={i} className="flex items-start gap-4 text-text-secondary text-sm md:text-base leading-relaxed">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 mt-2" />
                  {s}
                </li>
              ))}
            </ul>
          </div>

          <div className="glass-card p-8 lg:p-10 rounded-3xl relative overflow-hidden border-t-4 border-t-amber-500">
            <h3 className="text-lg font-bold text-white mb-6 flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center text-amber-400">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 8 12 12 14 14"/></svg>
              </div>
              Areas for Growth
            </h3>
            <ul className="space-y-4">
              {report.weaknesses.map((w, i) => (
                <li key={i} className="flex items-start gap-4 text-text-secondary text-sm md:text-base leading-relaxed">
                  <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0 mt-2" />
                  {w}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Detailed Q&A Analysis */}
      {report.questionBreakdown.length > 0 && (
        <div className="space-y-8 mb-16">
          <div className="flex items-center justify-between">
            <h3 className="text-2xl font-bold text-white flex items-center gap-3">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-accent-electric"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              Question Analysis
            </h3>
          </div>
          <div className="space-y-6">
            {report.questionBreakdown.map((entry, index) => (
              <QuestionAnalysisCard key={entry.questionId || index} entry={entry} index={index} />
            ))}
          </div>
        </div>
      )}

      {/* Proctored Violations */}
      {session?.violations && session.violations.length > 0 && (
        <div className="glass-card p-8 lg:p-10 rounded-3xl border border-error/30 bg-[#0a0a0f] relative overflow-hidden">
          <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-error/10 blur-[100px] rounded-full pointer-events-none" />
          <h3 className="text-xl font-bold text-error mb-4 flex items-center gap-3 relative z-10">
            <div className="w-10 h-10 rounded-xl bg-error/10 flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            </div>
            Integrity Flags
          </h3>
          <p className="text-text-secondary text-sm md:text-base mb-6 relative z-10">
            The proctoring system recorded <strong>{session.violations.length}</strong> event(s) during your interview.
          </p>
          <div className="bg-black/60 border border-white/5 rounded-2xl p-6 relative z-10 overflow-auto max-h-[300px] custom-scrollbar">
            <ul className="space-y-3 font-mono text-sm">
              {session.violations.map((v, i) => (
                <li key={i} className="flex gap-6 items-center p-3 rounded-lg hover:bg-white/[0.02] transition-colors border border-transparent hover:border-white/5">
                  <span className="text-error/60 shrink-0">[{new Date(v.timestamp).toLocaleTimeString()}]</span>
                  <span className="text-white flex-1">{v.type}</span>
                  <span className="text-text-muted uppercase text-xs tracking-widest bg-white/5 px-2 py-1 rounded">{v.severity}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

    </div>
  );
}
