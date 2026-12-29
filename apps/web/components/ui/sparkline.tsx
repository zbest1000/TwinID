import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Tiny trend chart: soft area, 1.8px line, emphasised endpoint. Token colours only.
 * `ariaLabel` is REQUIRED and must state the trend in words
 * ("Score rose from 41 on 27 Aug to 62 on 25 Nov") — the chart has no other text.
 * Renders nothing but the baseline when there are fewer than two points.
 */
export function Sparkline({
  data,
  ariaLabel,
  min,
  max,
  startLabel,
  endLabel,
  width = 260,
  height = 72,
  tone = 'accent',
  className,
}: {
  data: number[];
  ariaLabel: string;
  /** Fix the y-domain (e.g. 0 and 100 for scores) so small wobbles do not look dramatic. */
  min?: number;
  max?: number;
  /** Optional mono axis captions under the chart (dates). */
  startLabel?: string;
  endLabel?: string;
  width?: number;
  height?: number;
  tone?: 'accent' | 'neutral';
  className?: string;
}) {
  const padX = 4;
  const padTop = 6;
  const hasLabels = Boolean(startLabel || endLabel);
  const base = height - (hasLabels ? 14 : 2);
  const pts = data.filter((n) => Number.isFinite(n));
  const lo = min ?? Math.min(...pts);
  const hi = max ?? Math.max(...pts);
  const span = hi - lo || 1;
  const stroke = tone === 'accent' ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground))';
  const fill = tone === 'accent' ? 'hsl(var(--primary) / 0.13)' : 'hsl(var(--muted-foreground) / 0.12)';

  const coords = pts.map((v, i) => {
    const x = padX + (pts.length === 1 ? 0 : (i / (pts.length - 1)) * (width - padX * 2 - 8));
    const y = padTop + (1 - (v - lo) / span) * (base - padTop - 4);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as const;
  });
  const line = coords.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role="img"
      aria-label={ariaLabel}
      className={cn('block', className)}
    >
      {coords.length >= 2 && last && (
        <>
          <path d={`${line} V${base} H${coords[0]![0]} Z`} fill={fill} />
          <path d={line} fill="none" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={last[0]} cy={last[1]} r="3.5" fill={stroke} />
        </>
      )}
      <line x1={padX} y1={base} x2={width - padX} y2={base} stroke="hsl(var(--border))" />
      {startLabel && (
        <text x={padX} y={height - 2} fontSize="10" fill="hsl(var(--subtle-foreground))" fontFamily="var(--font-mono)">
          {startLabel}
        </text>
      )}
      {endLabel && (
        <text x={width - padX} y={height - 2} fontSize="10" textAnchor="end" fill="hsl(var(--subtle-foreground))" fontFamily="var(--font-mono)">
          {endLabel}
        </text>
      )}
    </svg>
  );
}
