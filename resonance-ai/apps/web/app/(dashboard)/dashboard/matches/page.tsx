import { createClient } from '@/lib/supabase/server';
import { ScoreGauge } from '@/components/ui/ScoreGauge';
import { ResumeSelectClient } from './ResumeSelectClient';
import { DeleteResumeButton } from './DeleteResumeButton';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Job Matches' };

type WwFilter = 'remote' | 'visa' | 'all';

type JobMatch = {
  id: string;
  similarity_score: number;
  rank: number;
  job: {
    id: string;
    title: string;
    company: string;
    location: string;
    location_type: 'remote' | 'onsite' | 'hybrid';
    country: string | null;
    visa_sponsorship: boolean;
    salary_min: number | null;
    salary_max: number | null;
    salary_currency: string;
    apply_url: string | null;
  };
};

type Resume = {
  id: string;
  file_name: string;
  created_at: string;
  storage_path: string;
  is_primary: boolean;
  status: string;
};

const WW_FILTER_OPTIONS: { value: WwFilter; label: string; desc: string }[] = [
  { value: 'remote',  label: '🌍 Remote Only',         desc: 'Fully remote jobs — apply from anywhere' },
  { value: 'visa',    label: '✈️ + Visa / Relocation', desc: 'Remote jobs plus those offering visa sponsorship or relocation support' },
  { value: 'all',     label: '🌐 All Jobs',            desc: 'Every worldwide listing including country-restricted onsite roles' },
];

function formatSalary(min: number | null, max: number | null, currency: string): string {
  if (!min && !max) return 'Salary not listed';
  const fmt = (n: number) =>
    n >= 1000 ? `${currency}${(n / 1000).toFixed(0)}k` : `${currency}${n}`;
  if (min && max) return `${fmt(min)} – ${fmt(max)}`;
  if (min) return `From ${fmt(min)}`;
  return `Up to ${fmt(max!)}`;
}

function EmptyState({
  worldwide,
  wwFilter,
  userCountry,
  worldwideHref,
  upgradeFilterHref,
}: {
  worldwide: boolean;
  wwFilter: WwFilter;
  userCountry: string | null;
  worldwideHref: string;
  upgradeFilterHref: string;
}) {
  const noCountrySet = !worldwide && !userCountry;

  let title: string;
  let message: string;
  let primaryHref: string;
  let primaryLabel: string;
  let secondaryHref: string | null = null;
  let secondaryLabel: string | null = null;

  if (noCountrySet) {
    title = 'Country not set';
    message = 'Set your country in Settings to filter local jobs. Worldwide mode shows all available matches.';
    primaryHref = '/dashboard/settings';
    primaryLabel = 'Go to Settings';
    secondaryHref = worldwideHref;
    secondaryLabel = 'View Worldwide';
  } else if (!worldwide) {
    title = 'No local jobs available';
    message = 'No job listings found in your country yet. Try Worldwide mode or check back after the next sync.';
    primaryHref = worldwideHref;
    primaryLabel = 'View Worldwide Matches';
  } else if (wwFilter === 'remote') {
    title = 'No remote jobs found';
    message = 'No fully remote jobs matched your resume right now. Try including visa/relocation jobs or view all worldwide listings.';
    primaryHref = upgradeFilterHref;
    primaryLabel = 'Include Visa & Relocation Jobs';
  } else if (wwFilter === 'visa') {
    title = 'No remote or visa jobs found';
    message = 'No remote or visa-sponsorship jobs matched your resume. Try viewing all worldwide jobs.';
    primaryHref = upgradeFilterHref;
    primaryLabel = 'View All Worldwide Jobs';
  } else {
    title = 'No matches yet';
    message = 'Upload your resume to see AI-powered job matches tailored to your experience.';
    primaryHref = '/dashboard/upload';
    primaryLabel = 'Upload Resume';
  }

  return (
    <div style={{ textAlign: 'center', padding: 'var(--space-20) var(--space-6)' }}>
      <div style={{
        width: '80px',
        height: '80px',
        borderRadius: 'var(--radius-xl)',
        background: noCountrySet ? 'rgba(139,92,246,0.12)' : 'var(--color-accent-subtle)',
        border: `1px solid ${noCountrySet ? 'rgba(139,92,246,0.3)' : 'var(--color-border)'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        margin: '0 auto var(--space-6)',
        color: 'var(--color-accent-electric)',
      }}>
        {noCountrySet ? (
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        ) : (
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        )}
      </div>
      <h3 style={{ marginBottom: 'var(--space-3)' }}>{title}</h3>
      <p style={{ maxWidth: '400px', margin: '0 auto var(--space-6)', color: 'var(--color-text-muted)' }}>{message}</p>
      <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'center', flexWrap: 'wrap' }}>
        <a href={primaryHref} className="btn btn-primary">{primaryLabel}</a>
        {secondaryHref && secondaryLabel && (
          <a href={secondaryHref} className="btn btn-ghost">{secondaryLabel}</a>
        )}
      </div>
    </div>
  );
}

export default async function MatchesPage({
  searchParams,
}: {
  searchParams: Promise<{ resumeId?: string; sort?: string; worldwide?: string; wwFilter?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('country')
    .eq('id', user.id)
    .single();

  const userCountry = (profile?.country as string | null | undefined) ?? null;

  const { data: resumes } = await supabase
    .from('resumes')
    .select('id, file_name, created_at, storage_path, is_primary, status')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .returns<Resume[]>();

  const selectedResumeId =
    params.resumeId ??
    resumes?.find((r) => r.is_primary)?.id ??
    resumes?.[0]?.id ??
    null;

  const sortBy = params.sort ?? 'similarity';
  const worldwide = params.worldwide === 'true';
  const wwFilter: WwFilter =
    params.wwFilter === 'visa' ? 'visa'
    : params.wwFilter === 'all' ? 'all'
    : 'remote'; // default

  const selectedResume = resumes?.find((r) => r.id === selectedResumeId) ?? null;
  const isProcessing =
    selectedResume != null &&
    ['pending', 'parsing', 'embedding'].includes(selectedResume.status);

  let rawMatches: JobMatch[] | null = null;
  let matchesError: string | null = null;

  if (selectedResumeId && !isProcessing) {
    const { data, error } = await supabase
      .from('matches')
      .select(
        'id, similarity_score, rank, job:jobs(id, title, company, location, location_type, country, visa_sponsorship, salary_min, salary_max, salary_currency, apply_url)',
      )
      .eq('resume_id', selectedResumeId)
      .order('similarity_score', { ascending: false })
      .limit(50);

    if (error) {
      matchesError = error.message;
    } else {
      rawMatches = data as unknown as JobMatch[];
    }
  }

  // Server-side JS filter — runs on the Next.js server, not in the browser
  const matches = rawMatches
    ?.filter((m) => m.job != null)
    .filter((m) => {
      if (!worldwide) {
        // Local: strictly match user's country; exclude null-country jobs
        if (!userCountry || !m.job.country) return false;
        return m.job.country.toUpperCase() === userCountry.toUpperCase();
      }
      // Worldwide — tiered filter
      if (wwFilter === 'remote') return m.job.location_type === 'remote';
      if (wwFilter === 'visa')   return m.job.location_type === 'remote' || m.job.visa_sponsorship;
      return true; // 'all'
    }) ?? null;

  // URL builder — keeps all current params in sync across every link
  const buildUrl = (overrides: Record<string, string>): string => {
    const base: Record<string, string> = {
      resumeId: selectedResumeId ?? '',
      sort: sortBy,
      worldwide: String(worldwide),
      wwFilter,
      ...overrides,
    };
    return `/dashboard/matches?${new URLSearchParams(base).toString()}`;
  };

  const worldwideHref = buildUrl({ worldwide: 'true', wwFilter: 'remote' });
  const upgradeFilterHref =
    wwFilter === 'remote' ? buildUrl({ wwFilter: 'visa' }) : buildUrl({ wwFilter: 'all' });

  const isPrimary = resumes?.find((r) => r.id === selectedResumeId)?.is_primary ?? false;

  return (
    <div className="animate-fade-in">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        marginBottom: 'var(--space-4)',
        flexWrap: 'wrap',
        gap: 'var(--space-4)',
      }}>
        <div>
          <h1 style={{ marginBottom: 'var(--space-2)' }}>Your Job Matches</h1>
          <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
            AI-curated roles ranked by semantic similarity to your resume.
            {isPrimary && (
              <span style={{ marginLeft: '8px', color: 'var(--color-teal-soft)', fontWeight: 700, fontSize: '12px' }}>
                ★ Active resume
              </span>
            )}
          </p>
        </div>

        {/* Controls row */}
        <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
          {resumes && resumes.length > 0 && (
            <form method="GET">
              <label htmlFor="resume-select" className="sr-only">Select resume</label>
              <ResumeSelectClient resumes={resumes} selectedResumeId={selectedResumeId} />
            </form>
          )}

          {selectedResumeId && resumes && (
            <DeleteResumeButton
              resumeId={selectedResumeId}
              storagePath={resumes.find((r) => r.id === selectedResumeId)?.storage_path ?? ''}
            />
          )}

          <a
            href={buildUrl({ sort: sortBy === 'similarity' ? 'recent' : 'similarity' })}
            className="btn btn-ghost btn-sm"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" />
              <line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
            </svg>
            {sortBy === 'similarity' ? 'Sort: Best Match' : 'Sort: Recent'}
          </a>

          {/* Local / Worldwide pill toggle */}
          <div style={{
            display: 'inline-flex',
            background: 'rgba(10,10,16,0.9)',
            borderRadius: '9999px',
            padding: '4px',
            border: '1px solid var(--color-border)',
            gap: '2px',
          }}>
            <a
              href={buildUrl({ worldwide: 'false' })}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '7px 18px', borderRadius: '9999px',
                fontSize: '13px', fontWeight: 500, textDecoration: 'none',
                ...(!worldwide
                  ? { background: 'var(--color-accent-electric)', color: '#fff', boxShadow: '0 2px 8px rgba(139,92,246,0.35)' }
                  : { color: 'var(--color-text-muted)' }),
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" />
              </svg>
              Local Matches
            </a>
            <a
              href={buildUrl({ worldwide: 'true' })}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '7px 18px', borderRadius: '9999px',
                fontSize: '13px', fontWeight: 500, textDecoration: 'none',
                ...(worldwide
                  ? { background: 'var(--color-accent-electric)', color: '#fff', boxShadow: '0 2px 8px rgba(139,92,246,0.35)' }
                  : { color: 'var(--color-text-muted)' }),
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" />
                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
              </svg>
              Worldwide Matches
            </a>
          </div>
        </div>
      </div>

      {/* ── Worldwide sub-filter bar ────────────────────────────────── */}
      {worldwide && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          marginBottom: 'var(--space-7)',
          flexWrap: 'wrap',
          padding: '10px 16px',
          background: 'rgba(139,92,246,0.06)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid rgba(139,92,246,0.18)',
        }}>
          <span style={{ fontSize: '12px', color: 'var(--color-text-muted)', fontWeight: 600, marginRight: '4px', whiteSpace: 'nowrap' }}>
            Show:
          </span>
          {WW_FILTER_OPTIONS.map((opt) => (
            <a
              key={opt.value}
              href={buildUrl({ wwFilter: opt.value })}
              title={opt.desc}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '5px 14px',
                borderRadius: '9999px',
                fontSize: '12px',
                fontWeight: 500,
                textDecoration: 'none',
                transition: 'background 0.12s, color 0.12s',
                ...(wwFilter === opt.value
                  ? { background: 'var(--color-accent-electric)', color: '#fff', boxShadow: '0 2px 6px rgba(139,92,246,0.3)' }
                  : { background: 'transparent', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)' }),
              }}
            >
              {opt.label}
            </a>
          ))}
          {matches != null && (
            <span style={{ marginLeft: 'auto', fontSize: '11px', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
              {matches.length} result{matches.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      )}

      {/* ── Content ────────────────────────────────────────────────── */}
      {matchesError ? (
        <div style={{ textAlign: 'center', padding: 'var(--space-20) var(--space-6)' }}>
          <div style={{
            width: '80px', height: '80px', borderRadius: 'var(--radius-xl)',
            background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto var(--space-6)', color: '#ef4444',
          }}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h3 style={{ marginBottom: 'var(--space-3)' }}>Failed to load matches</h3>
          <p style={{ maxWidth: '400px', margin: '0 auto var(--space-3)', color: 'var(--color-text-muted)' }}>
            There was a problem fetching your job matches. Make sure migrations 009 and 010 have been applied in the Supabase SQL editor.
          </p>
          <code style={{ fontSize: '11px', color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>
            {matchesError}
          </code>
        </div>
      ) : isProcessing ? (
        <div style={{ textAlign: 'center', padding: 'var(--space-20) var(--space-6)' }}>
          <div style={{
            width: '80px', height: '80px', borderRadius: 'var(--radius-xl)',
            background: 'var(--color-accent-subtle)', border: '1px solid var(--color-border)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto var(--space-6)', color: 'var(--color-accent-electric)',
          }}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
          </div>
          <h3 style={{ marginBottom: 'var(--space-3)' }}>Analysing your resume&hellip;</h3>
          <p style={{ maxWidth: '360px', margin: '0 auto', color: 'var(--color-text-muted)' }}>
            Your resume is being {selectedResume?.status === 'embedding' ? 'embedded' : 'parsed'}.
            Job matches will appear here once the pipeline completes.
          </p>
        </div>
      ) : !matches || matches.length === 0 ? (
        <EmptyState
          worldwide={worldwide}
          wwFilter={wwFilter}
          userCountry={userCountry}
          worldwideHref={worldwideHref}
          upgradeFilterHref={upgradeFilterHref}
        />
      ) : (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
          gap: 'var(--space-5)',
        }}>
          {matches.map((match, i) => (
            <article
              key={match.id}
              className="glass-card animate-fade-in"
              style={{
                padding: 'var(--space-6)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-4)',
                animationDelay: `${i * 60}ms`,
              }}
              aria-label={`${match.job.title} at ${match.job.company}`}
            >
              {/* Card header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 'var(--space-4)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h4 style={{ fontSize: 'var(--text-base)', marginBottom: 'var(--space-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {match.job.title}
                  </h4>
                  <p style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--color-accent-electric)', margin: 0 }}>
                    {match.job.company}
                  </p>
                </div>
                <ScoreGauge score={match.similarity_score} size={80} label="Match" />
              </div>

              {/* Badges */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                {/* Location */}
                <span className="badge badge-violet" style={{ maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '4px', flexShrink: 0 }} aria-hidden="true">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" />
                  </svg>
                  {match.job.location}
                </span>
                {/* Work type */}
                {match.job.location_type === 'remote' && (
                  <span className="badge badge-teal">🌍 Remote</span>
                )}
                {match.job.location_type === 'hybrid' && (
                  <span className="badge badge-violet">🏠 Hybrid</span>
                )}
                {match.job.location_type === 'onsite' && (
                  <span className="badge badge-info">🏢 Onsite</span>
                )}
                {/* Visa / relocation flag */}
                {match.job.visa_sponsorship && (
                  <span className="badge" style={{
                    background: 'rgba(234,179,8,0.12)',
                    color: '#ca8a04',
                    border: '1px solid rgba(234,179,8,0.3)',
                  }}>
                    ✈️ Visa Sponsorship
                  </span>
                )}
              </div>

              {/* Salary */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="12" y1="1" x2="12" y2="23" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                </svg>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
                  {formatSalary(match.job.salary_min, match.job.salary_max, match.job.salary_currency ?? 'USD')}
                </span>
              </div>

              {/* CTA */}
              {match.job.apply_url ? (
                <a
                  href={match.job.apply_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-sm"
                  style={{ marginTop: 'auto', justifyContent: 'center' }}
                >
                  View &amp; Apply
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ marginTop: 'auto' }}
                  disabled
                >
                  Link unavailable
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
