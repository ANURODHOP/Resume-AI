'use client';
import { useState } from 'react';

interface BulletDiffProps {
  original: string;
  rewritten: string;
  xyzScore: number;
  feedback: string;
  index: number;
}

export function BulletDiff({
  original,
  rewritten,
  xyzScore,
  feedback,
  index,
}: BulletDiffProps) {
  const [copied, setCopied] = useState(false);

  const scoreColor =
    xyzScore >= 8
      ? 'badge-success'
      : xyzScore >= 6
      ? 'badge-violet'
      : 'badge-warning';

  const handleCopy = async () => {
    await navigator.clipboard.writeText(rewritten);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="animate-fade-in"
      style={{
        animationDelay: `${index * 100}ms`,
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: 'var(--space-4)',
        marginBottom: 'var(--space-4)',
      }}
    >
      {/* Original */}
      <div
        className="glass-card"
        style={{
          padding: 'var(--space-5)',
          borderColor: 'rgba(239,68,68,0.2)',
        }}
      >
        <div className="badge badge-error" style={{ marginBottom: 'var(--space-3)' }}>
          Original
        </div>
        <p
          style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--color-text-secondary)',
            lineHeight: 1.6,
            margin: 0,
          }}
        >
          {original}
        </p>
      </div>

      {/* Rewritten */}
      <div
        className="glass-card"
        style={{
          padding: 'var(--space-5)',
          borderColor: 'rgba(16,185,129,0.2)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 'var(--space-3)',
          }}
        >
          <div className="badge badge-success">XYZ Rewrite</div>
          <span className={`badge ${scoreColor}`}>
            Score: {xyzScore.toFixed(1)}/10
          </span>
        </div>
        <p
          style={{
            fontSize: 'var(--text-sm)',
            color: 'var(--color-text-primary)',
            lineHeight: 1.6,
            marginBottom: 'var(--space-3)',
            flex: 1,
          }}
        >
          {rewritten}
        </p>
        {feedback && (
          <p
            style={{
              fontSize: 'var(--text-xs)',
              color: 'var(--color-text-muted)',
              fontStyle: 'italic',
              marginBottom: 'var(--space-3)',
              lineHeight: 1.5,
            }}
          >
            💡 {feedback}
          </p>
        )}
        <button
          id={`copy-bullet-${index}`}
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={handleCopy}
          aria-label={copied ? 'Copied to clipboard' : 'Copy rewritten bullet'}
        >
          {copied ? (
            <>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              Copied!
            </>
          ) : (
            <>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              Copy
            </>
          )}
        </button>
      </div>
    </div>
  );
}
