'use client';
import { useEffect, useState } from 'react';

interface ScoreGaugeProps {
  score: number; // 0-1 float (e.g. 0.94)
  size?: number;
  label?: string;
}

export function ScoreGauge({ score, size = 120, label }: ScoreGaugeProps) {
  const [animatedScore, setAnimatedScore] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setAnimatedScore(score), 100);
    return () => clearTimeout(timer);
  }, [score]);

  const pct = Math.round(animatedScore * 100);
  const radius = size / 2 - 10;
  const circumference = 2 * Math.PI * radius;
  // Fill 75% of circle (open at bottom)
  const arc = circumference * 0.75;
  const offset = arc - arc * animatedScore;
  const color =
    score >= 0.8 ? '#10b981' : score >= 0.6 ? '#a78bfa' : '#f59e0b';

  return (
    <div
      className="score-gauge"
      style={{ width: size, height: size }}
      aria-label={`Match score: ${pct}%`}
      role="img"
    >
      <svg width={size} height={size} style={{ transform: 'rotate(135deg)' }} aria-hidden="true">
        {/* Track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="8"
          strokeDasharray={`${arc} ${circumference - arc}`}
          strokeLinecap="round"
        />
        {/* Fill */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeDasharray={`${arc} ${circumference - arc}`}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{
            transition:
              'stroke-dashoffset 1s cubic-bezier(0.4,0,0.2,1), stroke 0.3s',
          }}
        />
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 2,
        }}
      >
        <span
          style={{
            fontSize: size * 0.22,
            fontWeight: 800,
            color,
            lineHeight: 1,
          }}
        >
          {pct}%
        </span>
        {label && (
          <span
            style={{
              fontSize: size * 0.11,
              color: 'var(--color-text-muted)',
              textAlign: 'center',
              lineHeight: 1.2,
            }}
          >
            {label}
          </span>
        )}
      </div>
    </div>
  );
}
