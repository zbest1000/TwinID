'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';
import { scoreBandFor } from '../../lib/severity';

const R = 54;
const C = 2 * Math.PI * R;
const SWEEP = C * 0.75; // 270° gauge

/**
 * Protection score: 270° ring, mono number, "of 100". Higher is better.
 * Draws once on mount (600ms, the single long animation in the system) and is static
 * under prefers-reduced-motion. The whole thing is one image for screen readers:
 * the aria-label states the score, the band and (if given) the change.
 * The ring is always the accent colour — the band word carries the judgement.
 */
export function ScoreRing({
  score,
  label = 'Protection score',
  band,
  detail,
  size = 148,
  className,
}: {
  /** 0–100, or null when there is no score yet (renders "—", empty track). */
  score: number | null;
  /** Name used in the aria-label. */
  label?: string;
  /** Band word; defaults to scoreBandFor(score).label. */
  band?: string;
  /** Extra words for the aria-label, e.g. "up 4 since last week". */
  detail?: string;
  size?: number;
  className?: string;
}) {
  const value = score === null ? null : Math.max(0, Math.min(100, Math.round(score)));
  const [drawn, setDrawn] = React.useState(false);
  React.useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const bandWord = value === null ? null : (band ?? scoreBandFor(value).label);
  const arc = value === null || !drawn ? 0 : (SWEEP * value) / 100;
  const text =
    value === null
      ? `${label}: not calculated yet`
      : `${label} ${value} of 100, ${bandWord}${detail ? `, ${detail}` : ''}`;

  return (
    <div
      role="img"
      aria-label={text}
      className={cn('relative shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 148 148" aria-hidden className="block">
        <g transform="rotate(135 74 74)" fill="none" strokeWidth="9" strokeLinecap="round">
          <circle cx="74" cy="74" r={R} stroke="hsl(var(--surface-3))" strokeDasharray={`${SWEEP} ${C}`} />
          {value !== null && value > 0 && (
            <circle
              cx="74"
              cy="74"
              r={R}
              stroke="hsl(var(--primary))"
              strokeDasharray={`${arc} ${C}`}
              style={{ transition: 'stroke-dasharray 600ms cubic-bezier(0.23, 1, 0.32, 1)' }}
            />
          )}
        </g>
      </svg>
      <div aria-hidden className="absolute inset-0 grid place-content-center text-center">
        <span className="font-mono text-score font-medium text-foreground">{value ?? '—'}</span>
        <span className="text-xs text-subtle-foreground">of 100</span>
      </div>
    </div>
  );
}
