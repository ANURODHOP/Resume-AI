'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  listResumes,
  reviewResumeFull,
  autoFixResume,
  applyResumeFixes,
  downloadResumeFile,
  type ResumeAsset,
  type ResumeAnalysis,
  type ResumeFixResult,
  type ResumeFix,
} from '@/lib/api';

// ─── Types ─────────────────────────────────────────────────────────────────────

type Phase = 'idle' | 'checking' | 'checked' | 'fixing' | 'fixed';

interface CachedCheck {
  analysis:  ResumeAnalysis;
  checkedAt: string;
  fixResult?: ResumeFixResult;
  applied?:   boolean;
}

// ─── localStorage helpers ─────────────────────────────────────────────────────

const CACHE_NS = 'resonance-check-v1';
function cacheKey(id: string)          { return `${CACHE_NS}:${id}`; }
function loadCache(id: string): CachedCheck | null {
  try { return JSON.parse(localStorage.getItem(cacheKey(id)) ?? 'null'); }
  catch { return null; }
}
function saveCache(id: string, data: CachedCheck) {
  try { localStorage.setItem(cacheKey(id), JSON.stringify(data)); } catch {}
}

// ─── Score Ring ───────────────────────────────────────────────────────────────

function ScoreRing({ score, size = 160 }: { score: number; size?: number }) {
  const r    = size / 2 - 14;
  const circ = 2 * Math.PI * r;
  const pct  = Math.min(score / 10, 1);
  const color =
    score >= 8 ? '#22c55e' :
    score >= 6 ? '#f59e0b' :
    score >= 4 ? '#f97316' : '#ef4444';
  const label =
    score >= 8 ? 'Excellent' :
    score >= 6 ? 'Good' :
    score >= 4 ? 'Fair' : 'Needs Work';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`Score ${score.toFixed(1)} out of 10`}>
        {/* Track */}
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={11} />
        {/* Fill */}
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={11}
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
          strokeLinecap="round"
          style={{ transformOrigin:'center', transform:'rotate(-90deg)', transition:'stroke-dashoffset 1.1s cubic-bezier(.4,0,.2,1)' }}
        />
        {/* Glow */}
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={2}
          strokeDasharray={circ}
          strokeDashoffset={circ * (1 - pct)}
          strokeLinecap="round"
          opacity={0.25}
          style={{ transformOrigin:'center', transform:'rotate(-90deg)', filter:'blur(4px)', transition:'stroke-dashoffset 1.1s cubic-bezier(.4,0,.2,1)' }}
        />
        {/* Score number */}
        <text x={size/2} y={size/2 - 6} textAnchor="middle" fill={color}
          fontSize={score >= 10 ? 30 : 34} fontWeight={800} fontFamily="system-ui, sans-serif" letterSpacing="-2">
          {score.toFixed(1)}
        </text>
        <text x={size/2} y={size/2 + 16} textAnchor="middle" fill="rgba(255,255,255,0.35)"
          fontSize={13} fontFamily="system-ui, sans-serif">
          /10
        </text>
      </svg>
      <span style={{
        fontSize: 11, fontWeight: 700, color,
        letterSpacing: '0.09em', textTransform: 'uppercase',
        padding: '3px 10px', borderRadius: 999,
        background: `${color}14`, border: `1px solid ${color}30`,
      }}>
        {label}
      </span>
    </div>
  );
}

// ─── Section Score Bar ────────────────────────────────────────────────────────

function SectionBar({ name, score, criticals }: { name: string; score: number; criticals: number }) {
  const pct   = (score / 10) * 100;
  const color =
    score >= 8 ? '#22c55e' :
    score >= 6 ? '#f59e0b' :
    score >= 4 ? '#f97316' : '#ef4444';

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ width: 88, fontSize: 12, color: 'var(--color-text-secondary)', fontWeight: 600, textAlign: 'right', flexShrink: 0, letterSpacing: '-0.01em' }}>
        {name}
      </div>
      <div style={{ flex: 1, height: 5, background: 'rgba(255,255,255,0.05)', borderRadius: 999, overflow: 'hidden' }}>
        <div style={{
          width: `${pct}%`, height: '100%', borderRadius: 999,
          background: `linear-gradient(90deg, ${color}88, ${color})`,
          transition: 'width 0.9s cubic-bezier(.4,0,.2,1)',
          boxShadow: `0 0 6px ${color}55`,
        }} />
      </div>
      <div style={{ width: 34, fontSize: 13, fontWeight: 700, color, textAlign: 'right', flexShrink: 0 }}>
        {score.toFixed(1)}
      </div>
      {criticals > 0 && (
        <div style={{
          width: 18, height: 18, borderRadius: 999,
          background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.25)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 9, fontWeight: 800, color: '#f87171', flexShrink: 0,
        }}>
          {criticals}
        </div>
      )}
    </div>
  );
}

// ─── Priority config ──────────────────────────────────────────────────────────

const P = {
  critical:    { color:'#f87171', bg:'rgba(239,68,68,0.07)',   border:'rgba(239,68,68,0.22)',   dot:'#ef4444', label:'Critical' },
  recommended: { color:'#fbbf24', bg:'rgba(251,191,36,0.07)', border:'rgba(251,191,36,0.22)', dot:'#f59e0b', label:'Recommended' },
  optional:    { color:'#4ade80', bg:'rgba(34,197,94,0.05)',  border:'rgba(34,197,94,0.18)',  dot:'#22c55e', label:'Optional' },
} as const;

// ─── Issue Row ────────────────────────────────────────────────────────────────

function IssueRow({
  change, section, idx,
}: {
  change: ResumeAnalysis['sections'][0]['changes'][0];
  section: string;
  idx: number;
}) {
  const [open, setOpen] = useState(change.priority === 'critical');
  const cfg = P[change.priority];

  return (
    <div style={{
      border: `1px solid ${cfg.border}`, borderRadius: 10, overflow: 'hidden',
      animation: `cf-slide 0.22s ease ${idx * 35}ms both`,
    }}>
      {/* Header — always visible, clickable */}
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 14px', background: open ? cfg.bg : 'transparent',
          border: 'none', cursor: 'pointer', textAlign: 'left',
          transition: 'background 0.15s',
        }}
      >
        <span style={{
          width: 8, height: 8, borderRadius: 999,
          background: cfg.dot, flexShrink: 0, boxShadow: `0 0 5px ${cfg.dot}88`,
        }} />
        <span style={{ fontSize: 11, fontWeight: 700, color: cfg.color, minWidth: 90 }}>{cfg.label}</span>
        <span style={{
          fontSize: 11, color: 'var(--color-text-muted)', fontWeight: 600,
          padding: '1px 7px', borderRadius: 999, background: 'rgba(255,255,255,0.05)',
        }}>{section}</span>
        <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontStyle: 'italic', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {change.location}
        </span>
        <svg
          width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          style={{ color: 'var(--color-text-muted)', flexShrink: 0, transition: 'transform 0.2s', transform: open ? 'rotate(180deg)' : 'none' }}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {/* Body — collapsible */}
      {open && (
        <div style={{ padding: '12px 14px 14px', display: 'flex', flexDirection: 'column', gap: 10, borderTop: `1px solid ${cfg.border}` }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>Issue</div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.65 }}>{change.issue}</p>
          </div>
          <div style={{ width: '100%', height: 1, background: 'rgba(255,255,255,0.04)' }} />
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#34d399', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>Suggestion</div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-primary)', lineHeight: 1.65 }}>{change.suggestion}</p>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Fix Card ─────────────────────────────────────────────────────────────────

function FixCard({
  fix, idx, editedText, onEdit,
}: {
  fix: ResumeFix;
  idx: number;
  editedText: string;
  onEdit: (val: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const cfg = P[fix.priority];
  const isEdited = editedText !== fix.fixed_text;

  const copy = async () => {
    await navigator.clipboard.writeText(editedText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div style={{
      border: `1px solid ${cfg.border}`, borderRadius: 14, overflow: 'hidden',
      background: 'var(--color-bg-card)',
      animation: `cf-slide 0.28s ease ${idx * 55}ms both`,
      boxShadow: `0 2px 16px rgba(0,0,0,0.2)`,
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '10px 18px', background: cfg.bg,
        borderBottom: `1px solid ${cfg.border}`,
      }}>
        <span style={{ width: 8, height: 8, borderRadius: 999, background: cfg.dot, flexShrink: 0, boxShadow: `0 0 6px ${cfg.dot}` }} />
        <span style={{ fontSize: 12, fontWeight: 700, color: cfg.color }}>{fix.section}</span>
        <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.2)' }}>·</span>
        <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontStyle: 'italic', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {fix.location}
        </span>
        {isEdited && (
          <span style={{ fontSize: 10, fontWeight: 700, color: '#fbbf24', padding: '2px 8px', borderRadius: 999, background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(251,191,36,0.3)', flexShrink: 0 }}>
            ✎ Edited
          </span>
        )}
        <span style={{ fontSize: 10, fontWeight: 700, color: cfg.color, padding: '2px 8px', borderRadius: 999, background: `${cfg.dot}18`, border: `1px solid ${cfg.border}`, flexShrink: 0 }}>
          {cfg.label}
        </span>
      </div>

      {/* Issue summary */}
      <div style={{ padding: '10px 18px 0', fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
        <strong style={{ color: 'var(--color-text-secondary)' }}>Issue: </strong>{fix.issue}
      </div>

      {/* Before / After */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: '14px 18px', gap: 12 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 800, color: '#f87171', textTransform: 'uppercase', letterSpacing: '0.09em', marginBottom: 8 }}>
            ✗ Before
          </div>
          <div style={{
            fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.65,
            padding: '10px 13px',
            background: 'rgba(239,68,68,0.04)', border: '1px solid rgba(239,68,68,0.1)', borderRadius: 8,
            fontStyle: 'italic', minHeight: 60,
          }}>
            {fix.original_text}
          </div>
        </div>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#34d399', textTransform: 'uppercase', letterSpacing: '0.09em' }}>
              ✦ After (AI Fixed) — editable
            </div>
            {isEdited && (
              <button
                type="button"
                onClick={() => onEdit(fix.fixed_text)}
                title="Reset to AI suggestion"
                style={{
                  fontSize: 10, fontWeight: 600, color: 'rgba(255,255,255,0.35)',
                  background: 'none', border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 5, padding: '2px 8px', cursor: 'pointer',
                  fontFamily: 'var(--font-sans)', transition: 'all 0.15s',
                }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#a78bfa'; (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(167,139,250,0.4)'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.35)'; (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.1)'; }}
              >
                ↺ Reset
              </button>
            )}
          </div>
          <textarea
            value={editedText}
            onChange={e => onEdit(e.target.value)}
            rows={4}
            style={{
              width: '100%', boxSizing: 'border-box',
              fontSize: 13, color: 'var(--color-text-primary)', lineHeight: 1.65,
              padding: '10px 13px',
              background: isEdited ? 'rgba(251,191,36,0.04)' : 'rgba(34,197,94,0.05)',
              border: isEdited ? '1px solid rgba(251,191,36,0.3)' : '1px solid rgba(34,197,94,0.14)',
              borderRadius: 8, minHeight: 60, resize: 'vertical',
              outline: 'none', fontFamily: 'var(--font-sans)',
              transition: 'border-color 0.15s, background 0.15s',
            }}
            onFocus={e => { e.currentTarget.style.borderColor = 'rgba(109,40,217,0.6)'; }}
            onBlur={e => { e.currentTarget.style.borderColor = isEdited ? 'rgba(251,191,36,0.3)' : 'rgba(34,197,94,0.14)'; }}
          />
          <div style={{ marginTop: 3, fontSize: 10, color: 'rgba(255,255,255,0.22)', textAlign: 'right' }}>
            {isEdited ? '✎ You edited this — will be applied as-is' : 'Click to edit before applying'}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div style={{ padding: '10px 18px', borderTop: '1px solid rgba(255,255,255,0.04)', display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" onClick={copy} style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '6px 14px', borderRadius: 7,
          background: copied ? 'rgba(34,197,94,0.1)' : 'rgba(255,255,255,0.04)',
          border: `1px solid ${copied ? 'rgba(34,197,94,0.3)' : 'rgba(255,255,255,0.07)'}`,
          color: copied ? '#22c55e' : 'var(--color-text-muted)',
          fontSize: 12, fontWeight: 600, cursor: 'pointer',
          fontFamily: 'var(--font-sans)', transition: 'all 0.15s',
        }}>
          {copied
            ? <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Copied!</>
            : <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy fixed text</>
          }
        </button>
      </div>
    </div>
  );
}

// ─── Download Modal ───────────────────────────────────────────────────────────

const DL_MESSAGES = [
  'Building your resume document…',
  'Applying AI fixes to the structure…',
  'Formatting sections and layout…',
  'Polishing fonts and spacing…',
  'Almost there — wrapping up…',
  'Just a moment, finalizing…',
  'Compressing the file…',
  'Done soon, hang tight!',
];

function DownloadConfirmModal({
  format,
  onConfirm,
  onCancel,
}: {
  format: 'docx' | 'pdf';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9000,
      background: 'rgba(5,5,12,0.75)',
      backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      animation: 'dl-backdrop 0.2s ease both',
    }}>
      <div style={{
        width: 420, borderRadius: 20,
        background: 'linear-gradient(160deg, rgba(18,18,30,0.98), rgba(12,12,22,0.98))',
        border: '1px solid rgba(109,40,217,0.35)',
        boxShadow: '0 24px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.04)',
        padding: '32px 32px 28px',
        animation: 'dl-scale 0.25s cubic-bezier(.34,1.56,.64,1) both',
      }}>
        {/* Icon */}
        <div style={{
          width: 56, height: 56, borderRadius: 16, marginBottom: 20,
          background: 'linear-gradient(135deg, rgba(109,40,217,0.25), rgba(13,148,136,0.2))',
          border: '1px solid rgba(109,40,217,0.3)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
        </div>

        <h2 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 800, letterSpacing: '-0.03em', color: '#fff' }}>
          Download as {format.toUpperCase()}
        </h2>
        <p style={{ margin: '0 0 20px', fontSize: 13, color: 'rgba(255,255,255,0.5)', lineHeight: 1.65 }}>
          Generating your document takes <strong style={{ color: '#fbbf24' }}>15–40 seconds</strong> — the server builds the full DOCX/PDF from scratch with all applied fixes.
        </p>

        {/* Time estimate bar */}
        <div style={{
          padding: '12px 14px',
          background: 'rgba(251,191,36,0.07)',
          border: '1px solid rgba(251,191,36,0.2)',
          borderRadius: 10, marginBottom: 24,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" strokeWidth="2" strokeLinecap="round">
              <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
            </svg>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#fbbf24' }}>Estimated wait time</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[['⚡ Typical', '15–25s'], ['🕐 Worst case', '~40s'], ['📄 File size', format === 'pdf' ? '~200–800 KB' : '~50–200 KB']].map(([label, val]) => (
              <div key={label} style={{ flex: 1, textAlign: 'center', padding: '6px 4px', background: 'rgba(255,255,255,0.04)', borderRadius: 7 }}>
                <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.35)', marginBottom: 2 }}>{label}</div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#fff' }}>{val}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            onClick={onCancel}
            style={{
              flex: 1, padding: '10px', borderRadius: 10,
              background: 'transparent', border: '1px solid rgba(255,255,255,0.1)',
              color: 'rgba(255,255,255,0.45)', fontSize: 13, fontWeight: 600,
              cursor: 'pointer', fontFamily: 'var(--font-sans)',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            style={{
              flex: 2, padding: '10px', borderRadius: 10,
              background: 'linear-gradient(135deg, #6d28d9, #0d9488)',
              border: 'none', color: '#fff', fontSize: 13, fontWeight: 700,
              cursor: 'pointer', fontFamily: 'var(--font-sans)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
              boxShadow: '0 4px 16px rgba(109,40,217,0.35)',
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            Yes, start download
          </button>
        </div>
      </div>
    </div>
  );
}

function DownloadProgressModal({ format }: { format: 'docx' | 'pdf' }) {
  const [msgIdx, setMsgIdx] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    // Cycle through messages every 3.5s
    const msgTimer = setInterval(() => {
      setMsgIdx(i => (i + 1) % DL_MESSAGES.length);
    }, 3500);
    // Tick elapsed every second
    const secTimer = setInterval(() => {
      setElapsed(s => s + 1);
    }, 1000);
    return () => { clearInterval(msgTimer); clearInterval(secTimer); };
  }, []);

  const progressPct = Math.min(elapsed / 35 * 100, 95); // never reach 100 until done

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9100,
      background: 'rgba(3,3,10,0.88)',
      backdropFilter: 'blur(16px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      animation: 'dl-backdrop 0.3s ease both',
      pointerEvents: 'all',
    }}>
      <div style={{
        width: 440, borderRadius: 24,
        background: 'linear-gradient(160deg, rgba(20,18,38,0.99), rgba(10,12,24,0.99))',
        border: '1px solid rgba(109,40,217,0.4)',
        boxShadow: '0 32px 100px rgba(0,0,0,0.7)',
        padding: '40px 36px 36px',
        animation: 'dl-scale 0.3s cubic-bezier(.34,1.56,.64,1) both',
        textAlign: 'center',
      }}>
        {/* Animated ring */}
        <div style={{ position: 'relative', width: 96, height: 96, margin: '0 auto 28px', animation: 'dl-glow 2s ease infinite' }}>
          <svg width="96" height="96" viewBox="0 0 96 96" style={{ position: 'absolute', inset: 0 }}>
            {/* track */}
            <circle cx="48" cy="48" r="38" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="6" />
            {/* animated arc */}
            <circle
              cx="48" cy="48" r="38"
              fill="none"
              stroke="url(#dl-ring-grad)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray="238.76"
              strokeDashoffset={238.76 - (238.76 * progressPct / 100)}
              style={{
                transformOrigin: 'center',
                transform: 'rotate(-90deg)',
                transition: 'stroke-dashoffset 1s cubic-bezier(.4,0,.2,1)',
              }}
            />
            <defs>
              <linearGradient id="dl-ring-grad" x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#a78bfa" />
                <stop offset="100%" stopColor="#2dd4bf" />
              </linearGradient>
            </defs>
          </svg>
          {/* Center icon */}
          <div style={{
            position: 'absolute', inset: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#a78bfa" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ animation: 'cf-pulse 1.8s ease infinite' }}>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </div>
        </div>

        {/* Format badge */}
        <div style={{ marginBottom: 16 }}>
          <span style={{
            fontSize: 11, fontWeight: 700,
            padding: '3px 12px', borderRadius: 999,
            background: format === 'pdf' ? 'rgba(2,132,199,0.15)' : 'rgba(13,148,136,0.15)',
            border: `1px solid ${format === 'pdf' ? 'rgba(2,132,199,0.35)' : 'rgba(13,148,136,0.35)'}`,
            color: format === 'pdf' ? '#38bdf8' : '#2dd4bf',
            letterSpacing: '0.08em',
          }}>
            Building {format.toUpperCase()} document
          </span>
        </div>

        {/* Cycling message */}
        <div
          key={msgIdx}
          style={{
            fontSize: 15, fontWeight: 700, color: '#fff',
            marginBottom: 6, letterSpacing: '-0.02em',
            animation: 'dl-msg 0.4s ease both',
          }}
        >
          {DL_MESSAGES[msgIdx]}
        </div>
        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.35)', marginBottom: 28 }}>
          {elapsed < 10
            ? 'This usually takes 15–40 seconds'
            : elapsed < 25
            ? `${elapsed}s elapsed — getting close…`
            : elapsed < 35
            ? `${elapsed}s elapsed — almost done!`
            : `${elapsed}s elapsed — just a moment more…`}
        </div>

        {/* Progress bar */}
        <div style={{
          height: 4, background: 'rgba(255,255,255,0.06)',
          borderRadius: 999, overflow: 'hidden', marginBottom: 16,
        }}>
          <div style={{
            height: '100%',
            width: `${progressPct}%`,
            background: 'linear-gradient(90deg, #6d28d9, #0d9488)',
            borderRadius: 999,
            transition: 'width 1s cubic-bezier(.4,0,.2,1)',
            boxShadow: '0 0 8px rgba(109,40,217,0.5)',
          }} />
        </div>

        {/* Dots */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: 5 }}>
          {[0,1,2].map(i => (
            <div key={i} style={{
              width: 5, height: 5, borderRadius: 999,
              background: '#a78bfa',
              animation: `cf-pulse 1.2s ease ${i * 0.25}s infinite`,
            }} />
          ))}
        </div>

        <p style={{ margin: '20px 0 0', fontSize: 11, color: 'rgba(255,255,255,0.2)', lineHeight: 1.5 }}>
          🔒 Please wait — do not close or navigate away
        </p>
      </div>
    </div>
  );
}

// ─── Spinner ──────────────────────────────────────────────────────────────────


function Spinner({ color = '#a78bfa' }: { color?: string }) {
  return (
    <svg style={{ animation: 'cf-spin 0.75s linear infinite' }} width="16" height="16" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" opacity="0.15" />
      <path d="M12 2a10 10 0 0 1 10 10" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function CheckFixPage() {
  const [resumes, setResumes]         = useState<ResumeAsset[]>([]);
  const [selectedId, setSelectedId]   = useState('');
  const [loadingResumes, setLoading]  = useState(true);

  const [phase, setPhase]             = useState<Phase>('idle');
  const [analysis, setAnalysis]       = useState<ResumeAnalysis | null>(null);
  const [fixResult, setFixResult]     = useState<ResumeFixResult | null>(null);
  const [checkedAt, setCheckedAt]     = useState<string | null>(null);
  const [error, setError]             = useState<string | null>(null);
  const [applied, setApplied]         = useState(false);
  const [applying, setApplying]       = useState(false);
  const [downloading, setDownloading] = useState(false);

  // ── Download flow state ────────────────────────────────────────────────────
  type DlPhase = 'idle' | 'confirm' | 'downloading';
  const [dlPhase, setDlPhase]           = useState<DlPhase>('idle');
  const [pendingFormat, setPendingFormat] = useState<'docx' | 'pdf'>('docx');

  // ── Editable fixes state (user edits per fix index) ──────────────────────
  const [editedFixes, setEditedFixes] = useState<Record<number, string>>({});


  // ── Load resumes & restore cache ──────────────────────────────────────────
  useEffect(() => {
    listResumes()
      .then(({ resumes: r }) => {
        setResumes(r);
        const primary = r.find(x => x.is_primary) ?? r[0];
        if (primary) {
          setSelectedId(primary.id);
          restoreCache(primary.id);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restoreCache = useCallback((id: string) => {
    const cache = loadCache(id);
    if (cache) {
      setAnalysis(cache.analysis);
      setCheckedAt(cache.checkedAt);
      setApplied(!!cache.applied);
      if (cache.fixResult) {
        setFixResult(cache.fixResult);
        // Pre-populate editedFixes with AI values
        const initEdits: Record<number, string> = {};
        cache.fixResult.fixes.forEach((f, i) => { initEdits[i] = f.fixed_text; });
        setEditedFixes(initEdits);
        setPhase('fixed');
      } else { setFixResult(null); setEditedFixes({}); setPhase('checked'); }
    } else {
      setAnalysis(null); setCheckedAt(null); setFixResult(null);
      setEditedFixes({}); setPhase('idle'); setApplied(false);
    }
    setError(null);
  }, []);

  const handleResumeChange = (id: string) => {
    setSelectedId(id);
    restoreCache(id);
  };

  // ── Analyze ───────────────────────────────────────────────────────────────
  const handleCheck = async () => {
    if (!selectedId) return;
    setPhase('checking');
    setError(null);
    try {
      const { analysis: a } = await reviewResumeFull(selectedId);
      const ts = new Date().toISOString();
      const cache: CachedCheck = { analysis: a, checkedAt: ts };
      saveCache(selectedId, cache);
      setAnalysis(a);
      setCheckedAt(ts);
      setPhase('checked');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed. Please try again.');
      setPhase('idle');
    }
  };

  // ── Auto-Fix ──────────────────────────────────────────────────────────────
  const handleFix = async () => {
    if (!selectedId || !analysis) return;
    setPhase('fixing');
    setError(null);
    try {
      const result = await autoFixResume(selectedId, analysis, {});
      const existing = loadCache(selectedId);
      if (existing) saveCache(selectedId, { ...existing, fixResult: result });
      setFixResult(result);
      // Pre-populate editable text with AI suggestions
      const initEdits: Record<number, string> = {};
      result.fixes.forEach((f, i) => { initEdits[i] = f.fixed_text; });
      setEditedFixes(initEdits);
      setPhase('fixed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-fix failed. Please try again.');
      setPhase('checked');
    }
  };

  // ── Apply Fixes (uses user-edited text) ──────────────────────────────────
  const handleApplyFixes = async () => {
    if (!selectedId || !fixResult?.fixes) return;
    setApplying(true);
    setError(null);
    try {
      // Merge user edits back into the fixes array before sending
      const fixesToApply = fixResult.fixes.map((f, i) => ({
        ...f,
        fixed_text: editedFixes[i] ?? f.fixed_text,
      }));
      await applyResumeFixes(selectedId, fixesToApply);
      setApplied(true);
      const existing = loadCache(selectedId);
      if (existing) saveCache(selectedId, { ...existing, applied: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply fixes to resume.');
    } finally {
      setApplying(false);
    }
  };

  // ── Download Resume ──────────────────────────────────────────────────────
  // Step 1: show confirm dialog
  const openDownloadConfirm = (format: 'docx' | 'pdf') => {
    setPendingFormat(format);
    setDlPhase('confirm');
  };

  // Step 2: user confirms → run actual download with loading overlay
  const handleDownload = async () => {
    const format = pendingFormat;
    if (!selectedId) return;
    setDlPhase('downloading');
    setDownloading(true);
    setError(null);
    try {
      // Build the fixes array merging any user edits
      const fixesToSend = (fixResult?.fixes ?? []).map((f, i) => ({
        ...f,
        fixed_text: editedFixes[i] ?? f.fixed_text,
      }));
      const blob = await downloadResumeFile(selectedId, fixesToSend, format);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const fileName = selectedResume?.file_name ? selectedResume.file_name.replace(/\.[^.]+$/, '') : 'resume';
      a.download = `${fileName}-fixed.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 10000);
    } catch (err) {

      console.error('[Download] failed:', err);
      setError(err instanceof Error ? err.message : 'Failed to download resume.');
    } finally {
      setDownloading(false);
      setDlPhase('idle');
    }

  };

  // ── Derived values ────────────────────────────────────────────────────────
  const selectedResume  = resumes.find(r => r.id === selectedId);
  const isReady         = selectedResume?.status === 'ready';
  const isAnalyzed      = phase === 'checked' || phase === 'fixed' || phase === 'fixing';
  const totalIssues     = analysis?.sections.reduce((s, sec) => s + sec.changes.length, 0) ?? 0;
  const criticalCount   = analysis?.sections.reduce((s, sec) => s + sec.changes.filter(c => c.priority === 'critical').length, 0) ?? 0;
  const fixableCount    = analysis?.sections.reduce((s, sec) => s + sec.changes.filter(c => c.priority !== 'optional').length, 0) ?? 0;
  const editedCount     = Object.values(editedFixes).filter((v, i) => v !== (fixResult?.fixes[i]?.fixed_text ?? '')).length;

  return (
    <div style={{ maxWidth: 1000, animation: 'cf-fade 0.35s ease forwards', pointerEvents: downloading ? 'none' : 'auto', userSelect: downloading ? 'none' : 'auto' }}>

      {/* ── Download confirm modal ────────────────────────────────────── */}
      {dlPhase === 'confirm' && (
        <DownloadConfirmModal
          format={pendingFormat}
          onConfirm={handleDownload}
          onCancel={() => setDlPhase('idle')}
        />
      )}

      {/* ── Download progress overlay ─────────────────────────────────── */}
      {dlPhase === 'downloading' && <DownloadProgressModal format={pendingFormat} />}
      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes cf-fade  { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:none} }
        @keyframes cf-slide { from{opacity:0;transform:translateY(12px)} to{opacity:1;transform:none} }
        @keyframes cf-spin  { to{transform:rotate(360deg)} }
        @keyframes cf-pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
        @keyframes dl-backdrop { from{opacity:0} to{opacity:1} }
        @keyframes dl-scale { from{opacity:0;transform:scale(0.92) translateY(16px)} to{opacity:1;transform:scale(1) translateY(0)} }
        @keyframes dl-bar { from{width:0%} to{width:100%} }
        @keyframes dl-msg { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }
        @keyframes dl-ring { from{stroke-dashoffset:201} to{stroke-dashoffset:0} }
        @keyframes dl-glow { 0%,100%{box-shadow:0 0 20px rgba(109,40,217,0.4)} 50%{box-shadow:0 0 40px rgba(109,40,217,0.7),0 0 60px rgba(13,148,136,0.3)} }
      `}} />

      {/* ── Page header ────────────────────────────────────────────────── */}
      <div style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 10, flexShrink: 0,
            background: 'linear-gradient(135deg, rgba(109,40,217,0.25), rgba(13,148,136,0.25))',
            border: '1px solid rgba(109,40,217,0.25)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="url(#cf-hdr-grad)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <defs>
                <linearGradient id="cf-hdr-grad" x1="0" y1="0" x2="24" y2="24">
                  <stop offset="0%" stopColor="#a78bfa"/>
                  <stop offset="100%" stopColor="#2dd4bf"/>
                </linearGradient>
              </defs>
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              <polyline points="9 12 11 14 15 10"/>
            </svg>
          </div>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.04em', margin: 0, lineHeight: 1.1 }}>
              Check &amp; Fix Resume
            </h1>
          </div>
        </div>
        <p style={{ color: 'var(--color-text-muted)', fontSize: 13, margin: '0 0 0 48px', lineHeight: 1.6 }}>
          AI scores every section of your resume, lists all issues by priority, then&nbsp;
          <strong style={{ color: 'var(--color-text-secondary)' }}>auto-generates before/after fixes</strong> — ready to paste.
        </p>
      </div>

      {/* ── Resume selector card ──────────────────────────────────────── */}
      <div style={{
        background: 'var(--color-bg-card)', border: '1px solid var(--color-border-subtle)',
        borderRadius: 16, marginBottom: 24, overflow: 'hidden',
      }}>
        <div style={{
          padding: '20px 24px',
          display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap',
        }}>
          {/* Dropdown */}
          <div style={{ flex: 1, minWidth: 220 }}>
            <label style={{
              display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)',
              textTransform: 'uppercase', letterSpacing: '0.09em', marginBottom: 9,
            }}>
              Select resume
            </label>
            {loadingResumes ? (
              <div style={{ height: 42, background: 'rgba(255,255,255,0.03)', borderRadius: 8 }} />
            ) : resumes.length === 0 ? (
              <div style={{ padding: '11px 14px', background: 'rgba(248,113,113,0.06)', border: '1px solid rgba(248,113,113,0.15)', borderRadius: 8, fontSize: 13, color: '#f87171' }}>
                No resumes found. <a href="/dashboard/upload" style={{ color: '#a78bfa', textDecoration: 'none', fontWeight: 600 }}>Upload one →</a>
              </div>
            ) : (
              <select
                id="cf-resume-select"
                value={selectedId}
                onChange={e => handleResumeChange(e.target.value)}
                style={{
                  width: '100%', padding: '11px 36px 11px 14px',
                  background: 'rgba(255,255,255,0.03)', border: '1px solid var(--color-border-subtle)',
                  borderRadius: 8, color: 'var(--color-text-primary)', fontSize: 13,
                  fontFamily: 'var(--font-sans)', cursor: 'pointer', outline: 'none', appearance: 'none',
                  backgroundImage: `url("data:image/svg+xml,%3Csvg width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%234a4868' stroke-width='2' xmlns='http://www.w3.org/2000/svg'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`,
                  backgroundRepeat: 'no-repeat', backgroundPosition: 'right 12px center',
                  transition: 'border-color 0.15s',
                }}
              >
                {resumes.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.file_name}{r.is_primary ? ' ★ Primary' : ''}
                  </option>
                ))}
              </select>
            )}
            {selectedResume && selectedResume.status !== 'ready' && (
              <p style={{ margin: '7px 0 0', fontSize: 11, color: '#f59e0b' }}>
                ⚠ Resume is still processing ({selectedResume.status}) — analysis will be available once complete
              </p>
            )}
          </div>

          {/* Status / Action */}
          <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 12 }}>
            {isAnalyzed ? (
              /* Already analyzed */
              <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                padding: '10px 16px', borderRadius: 10,
                background: 'rgba(34,197,94,0.07)', border: '1px solid rgba(34,197,94,0.2)',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#22c55e' }}>Analyzed</div>
                  {checkedAt && (
                    <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                      {new Date(checkedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </div>
                  )}
                </div>
              </div>
            ) : phase === 'checking' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px' }}>
                <Spinner />
                <span style={{ fontSize: 13, color: '#a78bfa', fontWeight: 600 }}>Analyzing resume…</span>
              </div>
            ) : (
              <button
                id="cf-analyze-btn"
                type="button"
                onClick={handleCheck}
                disabled={!selectedId || !isReady}
                style={{
                  display: 'flex', alignItems: 'center', gap: 9,
                  padding: '12px 24px', borderRadius: 10,
                  background: 'linear-gradient(135deg, #6d28d9 0%, #0d9488 100%)',
                  color: '#fff', fontSize: 14, fontWeight: 700,
                  fontFamily: 'var(--font-sans)', letterSpacing: '-0.02em',
                  border: 'none', cursor: !selectedId || !isReady ? 'not-allowed' : 'pointer',
                  opacity: !selectedId || !isReady ? 0.4 : 1,
                  transition: 'opacity 0.15s, transform 0.1s',
                  boxShadow: '0 4px 20px rgba(109,40,217,0.35)',
                  transform: 'translateY(0)',
                }}
                onMouseEnter={e => { if (isReady) (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)'; }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
                Analyze Resume
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Error banner ─────────────────────────────────────────────── */}
      {error && (
        <div style={{
          display: 'flex', gap: 10, alignItems: 'flex-start', marginBottom: 20,
          background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.2)',
          borderRadius: 10, padding: '13px 16px', fontSize: 13, color: '#f87171', lineHeight: 1.55,
        }} role="alert">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink:0, marginTop:1 }}>
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          {error}
        </div>
      )}

      {/* ── Idle empty state ─────────────────────────────────────────── */}
      {phase === 'idle' && !error && selectedResume && (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          padding: '60px 24px', textAlign: 'center',
          background: 'var(--color-bg-card)', border: '1px solid var(--color-border-subtle)',
          borderRadius: 16,
        }}>
          <div style={{
            width: 72, height: 72, borderRadius: 20, marginBottom: 20,
            background: 'linear-gradient(135deg, rgba(109,40,217,0.15), rgba(13,148,136,0.15))',
            border: '1px solid rgba(109,40,217,0.2)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="url(#cf-idle-grad)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <defs>
                <linearGradient id="cf-idle-grad" x1="0" y1="0" x2="24" y2="24">
                  <stop offset="0%" stopColor="#a78bfa"/>
                  <stop offset="100%" stopColor="#2dd4bf"/>
                </linearGradient>
              </defs>
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              <polyline points="9 12 11 14 15 10"/>
            </svg>
          </div>
          <h2 style={{ fontSize: 18, fontWeight: 700, letterSpacing: '-0.03em', margin: '0 0 8px', color: 'var(--color-text-primary)' }}>
            Ready to analyze <span style={{ color: '#a78bfa' }}>{selectedResume.file_name}</span>
          </h2>
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', lineHeight: 1.7, maxWidth: 420, margin: '0 0 28px' }}>
            Click <strong style={{ color: 'var(--color-text-secondary)' }}>Analyze Resume</strong> above to get an AI health score, section-by-section breakdown, and a full list of issues ranked by priority.
          </p>
          <div style={{ display: 'flex', gap: 24, fontSize: 12, color: 'var(--color-text-muted)' }}>
            {[
              { icon: '🎯', text: 'Section scores' },
              { icon: '📋', text: 'Issue breakdown' },
              { icon: '✨', text: 'Auto-fix generation' },
            ].map(({ icon, text }) => (
              <div key={text} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>{icon}</span><span>{text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Analysis Results ─────────────────────────────────────────── */}
      {isAnalyzed && analysis && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, animation: 'cf-fade 0.4s ease both' }}>

          {/* Score + Section Bars row */}
          <div style={{
            display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 28,
            background: 'var(--color-bg-card)', border: '1px solid var(--color-border-subtle)',
            borderRadius: 16, overflow: 'hidden',
          }}>
            {/* Left: ring + badges */}
            <div style={{
              padding: '32px 28px 32px 32px',
              background: 'linear-gradient(135deg, rgba(109,40,217,0.06), rgba(13,148,136,0.04))',
              borderRight: '1px solid var(--color-border-subtle)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20,
            }}>
              <ScoreRing score={analysis.overall_score} size={160} />
              {/* Issue summary chips */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                {criticalCount > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.18)' }}>
                    <span style={{ width: 7, height: 7, borderRadius: 999, background: '#ef4444', boxShadow: '0 0 5px #ef4444' }} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#f87171' }}>{criticalCount} critical issue{criticalCount > 1 ? 's' : ''}</span>
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>{totalIssues} total issues</span>
                </div>
              </div>
            </div>

            {/* Right: summary + section bars */}
            <div style={{ padding: '32px 28px 28px 0' }}>
              {/* AI summary */}
              <p style={{
                margin: '0 0 24px', fontSize: 14, color: 'var(--color-text-secondary)',
                lineHeight: 1.75, fontStyle: 'italic',
                borderLeft: '3px solid rgba(109,40,217,0.4)', paddingLeft: 14,
              }}>
                {analysis.summary}
              </p>

              {/* Section breakdown */}
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 14 }}>
                Section scores
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {analysis.sections.map(s => (
                  <SectionBar
                    key={s.name}
                    name={s.name}
                    score={s.score}
                    criticals={s.changes.filter(c => c.priority === 'critical').length}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Issues List */}
          {totalIssues > 0 && (
            <div style={{
              background: 'var(--color-bg-card)', border: '1px solid var(--color-border-subtle)',
              borderRadius: 16, overflow: 'hidden',
            }}>
              <div style={{
                padding: '16px 22px', borderBottom: '1px solid var(--color-border-subtle)',
                display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(255,255,255,0.015)',
              }}>
                <h2 style={{ margin: 0, fontSize: 14, fontWeight: 700, letterSpacing: '-0.02em' }}>Issues Found</h2>
                <div style={{ display: 'flex', gap: 6 }}>
                  {criticalCount > 0 && (
                    <span style={{ padding: '2px 9px', borderRadius: 999, background: 'rgba(239,68,68,0.1)', color: '#f87171', fontSize: 11, fontWeight: 700 }}>
                      🔴 {criticalCount} critical
                    </span>
                  )}
                  <span style={{ padding: '2px 9px', borderRadius: 999, background: 'rgba(255,255,255,0.05)', color: 'var(--color-text-muted)', fontSize: 11, fontWeight: 600 }}>
                    {totalIssues} total
                  </span>
                </div>
                <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--color-text-muted)' }}>
                  Click an issue to expand
                </div>
              </div>
              <div style={{ padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {analysis.sections.flatMap(section =>
                  section.changes
                    .slice()
                    .sort((a, b) => {
                      const order: Record<string, number> = { critical: 0, recommended: 1, optional: 2 };
                      return (order[a.priority] ?? 3) - (order[b.priority] ?? 3);
                    })
                    .map((change, i) => (
                      <IssueRow key={`${section.name}-${i}`} change={change} section={section.name} idx={i} />
                    ))
                )}
              </div>
            </div>
          )}

          {/* Auto-Fix CTA (shown before fixing) */}
          {phase === 'checked' && fixableCount > 0 && (
            <div style={{
              padding: '26px 28px',
              background: 'linear-gradient(135deg, rgba(109,40,217,0.09), rgba(13,148,136,0.09))',
              border: '1px solid rgba(109,40,217,0.18)',
              borderRadius: 16,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16,
            }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.03em', marginBottom: 4 }}>
                  {criticalCount > 0
                    ? `Fix ${criticalCount} critical issue${criticalCount > 1 ? 's' : ''} + ${fixableCount - criticalCount} recommended`
                    : `Fix ${fixableCount} recommended issue${fixableCount > 1 ? 's' : ''}`
                  }
                </div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                  AI will generate improved <strong style={{ color: 'var(--color-text-secondary)' }}>Before → After</strong> text for each issue — copy and paste directly into your resume.
                </div>
              </div>
              {/* Button row — only Auto-Fix */}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  id="cf-fix-btn"
                  type="button"
                  onClick={handleFix}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 9,
                    padding: '13px 28px', borderRadius: 10,
                    background: '#6d28d9', color: '#fff',
                    fontSize: 14, fontWeight: 700, fontFamily: 'var(--font-sans)',
                    letterSpacing: '-0.02em', border: 'none', cursor: 'pointer',
                    boxShadow: '0 4px 20px rgba(109,40,217,0.4)',
                    transition: 'transform 0.1s, box-shadow 0.1s',
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-1px)'; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 6px 24px rgba(109,40,217,0.5)'; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(0)'; (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 4px 20px rgba(109,40,217,0.4)'; }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                  </svg>
                  Auto-Fix All Issues
                </button>
              </div>
            </div>
          )}

          {/* Fixing spinner — auto-fix */}
          {phase === 'fixing' && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 14,
              padding: '22px 28px', borderRadius: 16,
              background: 'rgba(109,40,217,0.07)', border: '1px solid rgba(109,40,217,0.2)',
            }}>
              <Spinner />
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#a78bfa', marginBottom: 3 }}>Generating fixes…</div>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                  AI is reading your resume and crafting improved versions for each issue
                </div>
              </div>
            </div>
          )}

          {/* Fix Results */}
          {phase === 'fixed' && fixResult && (
            <div style={{ animation: 'cf-fade 0.4s ease both' }}>
              {/* Fix header */}
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                marginBottom: 16, flexWrap: 'wrap', gap: 10,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <h2 style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.03em', margin: 0 }}>
                    Auto-Fix Results
                  </h2>
                  <span style={{
                    padding: '3px 10px', borderRadius: 999,
                    background: 'rgba(34,197,94,0.12)', color: '#22c55e',
                    fontSize: 11, fontWeight: 700,
                  }}>
                    {fixResult.fixes.length} fix{fixResult.fixes.length !== 1 ? 'es' : ''} generated
                  </span>
                  {editedCount > 0 && (
                    <span style={{
                      padding: '3px 10px', borderRadius: 999,
                      background: 'rgba(251,191,36,0.12)', color: '#fbbf24',
                      fontSize: 11, fontWeight: 700,
                    }}>
                      ✎ {editedCount} edited by you
                    </span>
                  )}
                </div>
              </div>

              {/* Summary */}
              {fixResult.fixed_summary && (
                <div style={{
                  marginBottom: 20, padding: '13px 18px',
                  background: 'rgba(34,197,94,0.06)', border: '1px solid rgba(34,197,94,0.15)',
                  borderRadius: 10, fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.7,
                }}>
                  ✦ {fixResult.fixed_summary}
                </div>
              )}

              {/* Apply & Download Panel */}
              <div style={{
                marginBottom: 20, padding: '20px 24px',
                background: 'linear-gradient(135deg, rgba(109,40,217,0.06), rgba(13,148,136,0.06))',
                border: '1px solid rgba(109,40,217,0.18)',
                borderRadius: 14,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16,
              }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.02em', marginBottom: 4 }}>
                    {applied ? '✓ Fixes Applied Directly to Resume!' : 'Apply Fixes & Update Resume'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                    {applied
                      ? 'Your database resume structure is updated.'
                      : 'Update your resume data directly in our database using these AI modifications.'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  {!applied ? (
                    <button
                      type="button"
                      onClick={handleApplyFixes}
                      disabled={applying}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        padding: '10px 18px', borderRadius: 8,
                        background: '#6d28d9', color: '#fff',
                        fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-sans)',
                        border: 'none', cursor: 'pointer',
                        boxShadow: '0 4px 12px rgba(109,40,217,0.3)',
                        transition: 'all 0.15s',
                      }}
                    >
                      {applying ? <Spinner color="#fff" /> : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                      Apply Fixes
                    </button>
                  ) : (
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      padding: '10px 18px', borderRadius: 8,
                      background: 'rgba(34,197,94,0.1)', color: '#22c55e',
                      fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-sans)',
                      border: '1px solid rgba(34,197,94,0.2)',
                    }}>
                      ✓ Applied
                    </div>
                  )}
                </div>
              </div>

              {/* Fix cards — each is editable */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {fixResult.fixes.map((fix, i) => (
                  <FixCard
                    key={i}
                    fix={fix}
                    idx={i}
                    editedText={editedFixes[i] ?? fix.fixed_text}
                    onEdit={val => setEditedFixes(prev => ({ ...prev, [i]: val }))}
                  />
                ))}
              </div>

              {/* Placeholder warning */}
              <div style={{
                marginTop: 20, padding: '13px 16px', borderRadius: 10,
                background: 'rgba(251,191,36,0.06)', border: '1px solid rgba(251,191,36,0.15)',
                fontSize: 12, color: '#fbbf24', lineHeight: 1.65,
              }}>
                <strong>Metric placeholders:</strong> Text in{' '}
                <mark style={{ background: 'rgba(251,191,36,0.18)', color: '#fbbf24', borderRadius: 3, padding: '0 3px', fontWeight: 700 }}>
                  [brackets]
                </mark>
                {' '}needs your real numbers before adding to your resume. These are estimates — always fill them with your actual data.
              </div>
            </div>
          )}

          {/* All good state */}
          {phase === 'checked' && fixableCount === 0 && totalIssues === 0 && (
            <div style={{
              textAlign: 'center', padding: '32px 24px',
              background: 'rgba(34,197,94,0.05)', border: '1px solid rgba(34,197,94,0.15)',
              borderRadius: 16,
            }}>
              <div style={{ fontSize: 40, marginBottom: 10 }}>🎉</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#22c55e', marginBottom: 6 }}>Your resume looks great!</div>
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>No critical or recommended changes found. Only minor optional polish remains.</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
