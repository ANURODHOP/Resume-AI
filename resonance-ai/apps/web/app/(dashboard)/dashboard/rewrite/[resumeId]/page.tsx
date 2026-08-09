'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Bullet = { original: string; rewritten: string; xyz_score: number; feedback: string };

type ExperienceEntry = {
  company: string;
  title: string;
  start_date: string;
  end_date: string | null;
  bullets: string[];
};

export default function RewritePage() {
  const params = useParams();
  const resumeId = params.resumeId as string;

  const [bullets, setBullets] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [results, setResults] = useState<Bullet[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchingResume, setFetchingResume] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadBullets() {
      const supabase = createClient();
      const { data } = await supabase
        .from('resumes')
        .select('parsed_json')
        .eq('id', resumeId)
        .single();
      
      const experience: ExperienceEntry[] = data?.parsed_json?.experience ?? [];
      const allBullets = experience.flatMap((e: ExperienceEntry) =>
        e.bullets.map((b: string) => b)
      );
      setBullets(allBullets);
      setFetchingResume(false);
    }
    loadBullets();
  }, [resumeId]);

  function toggleBullet(i: number) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });
  }

  async function handleRewrite() {
    if (selected.size === 0) return;
    setLoading(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const apiBase = process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000';
      const res = await fetch(`${apiBase}/api/v1/resumes/${resumeId}/rewrite`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token}`,
        },
        body: JSON.stringify({
          bullets: Array.from(selected).map(i => bullets[i]),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as any;
        throw new Error(err?.error?.message ?? 'Rewrite failed');
      }
      const json = await res.json() as any;
      setResults(json.data.rewrites);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  if (fetchingResume) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '300px' }}>
        <div className="spinner" style={{ width: 32, height: 32, border: '3px solid var(--color-border)', borderTopColor: 'var(--color-accent-primary)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '760px', margin: '0 auto' }} className="animate-fade-in">
      <div style={{ marginBottom: 'var(--space-8)' }}>
        <h1 style={{ marginBottom: 'var(--space-2)' }}>Rewrite Bullets with AI</h1>
        <p>Select resume bullet points below. The AI will rewrite them using the <strong>XYZ formula</strong>: <em>&ldquo;Accomplished [X], measured by [Y], by doing [Z].&rdquo;</em></p>
      </div>

      {bullets.length === 0 ? (
        <div className="glass-card" style={{ padding: 'var(--space-8)', textAlign: 'center' }}>
          <p style={{ color: 'var(--color-text-muted)' }}>No bullet points found in this resume. Make sure the resume was processed successfully.</p>
          <a href="/dashboard/upload" className="btn btn-primary" style={{ marginTop: 'var(--space-4)' }}>Upload Resume</a>
        </div>
      ) : (
        <>
          {/* Bullet selector */}
          {results.length === 0 && (
            <div className="glass-card" style={{ padding: 'var(--space-6)', marginBottom: 'var(--space-6)' }}>
              <h3 style={{ fontSize: 'var(--text-base)', fontWeight: 600, marginBottom: 'var(--space-4)' }}>
                Select bullets to rewrite ({selected.size} selected)
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                {bullets.map((bullet, i) => (
                  <label
                    key={i}
                    id={`bullet-label-${i}`}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 'var(--space-3)',
                      padding: 'var(--space-3) var(--space-4)',
                      borderRadius: 'var(--radius-md)',
                      border: `1px solid ${selected.has(i) ? 'var(--color-accent-primary)' : 'var(--color-border-subtle)'}`,
                      background: selected.has(i) ? 'var(--color-accent-subtle)' : 'transparent',
                      cursor: 'pointer',
                      transition: 'all var(--transition-fast)',
                    }}
                  >
                    <input
                      type="checkbox"
                      id={`bullet-check-${i}`}
                      checked={selected.has(i)}
                      onChange={() => toggleBullet(i)}
                      style={{ marginTop: '2px', accentColor: 'var(--color-accent-primary)', flexShrink: 0 }}
                    />
                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                      {bullet}
                    </span>
                  </label>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 'var(--space-3)', marginTop: 'var(--space-5)' }}>
                <button
                  id="select-all-bullets-btn"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelected(new Set(bullets.map((_, i) => i)))}
                >
                  Select All
                </button>
                <button
                  id="rewrite-selected-btn"
                  type="button"
                  className="btn btn-primary"
                  onClick={handleRewrite}
                  disabled={selected.size === 0 || loading}
                  style={{ opacity: selected.size === 0 ? 0.5 : 1 }}
                >
                  {loading ? 'Rewriting…' : `Rewrite ${selected.size} Bullet${selected.size !== 1 ? 's' : ''}`}
                </button>
              </div>
              {error && (
                <p role="alert" style={{ color: '#ef4444', fontSize: 'var(--text-sm)', marginTop: 'var(--space-3)' }}>
                  {error}
                </p>
              )}
            </div>
          )}

          {/* Results */}
          {results.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-2)' }}>
                <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, margin: 0 }}>Rewritten Bullets</h3>
                <button
                  id="rewrite-again-btn"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setResults([]); setSelected(new Set()); }}
                >
                  ← Select again
                </button>
              </div>
              {results.map((r, i) => (
                <div key={i} className="glass-card" style={{ padding: 'var(--space-6)' }}>
                  {/* Score badge */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-4)' }}>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Bullet {i + 1}</span>
                    <span style={{
                      fontSize: 'var(--text-xs)', fontWeight: 700, padding: '2px 10px',
                      borderRadius: 'var(--radius-full)',
                      background: r.xyz_score >= 7 ? 'rgba(16,185,129,0.15)' : r.xyz_score >= 4 ? 'rgba(234,179,8,0.15)' : 'rgba(239,68,68,0.15)',
                      color: r.xyz_score >= 7 ? '#10b981' : r.xyz_score >= 4 ? '#eab308' : '#ef4444',
                      border: `1px solid ${r.xyz_score >= 7 ? 'rgba(16,185,129,0.3)' : r.xyz_score >= 4 ? 'rgba(234,179,8,0.3)' : 'rgba(239,68,68,0.3)'}`,
                    }}>XYZ Score: {r.xyz_score}/10</span>
                  </div>
                  {/* Before */}
                  <div style={{ marginBottom: 'var(--space-3)' }}>
                    <p style={{ fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>Before</p>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)', padding: 'var(--space-3)', background: 'rgba(255,255,255,0.03)', borderRadius: 'var(--radius-md)', borderLeft: '3px solid var(--color-border)', margin: 0 }}>
                      {r.original}
                    </p>
                  </div>
                  {/* After */}
                  <div style={{ marginBottom: 'var(--space-3)' }}>
                    <p style={{ fontSize: 'var(--text-xs)', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#10b981', marginBottom: 'var(--space-2)' }}>After</p>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)', padding: 'var(--space-3)', background: 'rgba(16,185,129,0.05)', borderRadius: 'var(--radius-md)', borderLeft: '3px solid #10b981', margin: 0 }}>
                      {r.rewritten}
                    </p>
                  </div>
                  {/* Feedback */}
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: 0, fontStyle: 'italic' }}>
                    💡 {r.feedback}
                  </p>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
