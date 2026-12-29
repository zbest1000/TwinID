import * as React from 'react';
import Link from 'next/link';
import { cn } from '../../lib/utils';
import type { SeverityLevel } from '../../lib/severity';
import { SeverityBadge } from './severity-badge';
import { ProgressBar } from './progress-bar';

export interface KpiProps {
  label: string;
  /** The number. Rendered in Geist Mono, tabular. Use "—" when unknown, never 0. */
  value: React.ReactNode;
  /** Small unit after the value, e.g. "/100" or "days". */
  suffix?: React.ReactNode;
  /** One short line of context under the value. */
  hint?: React.ReactNode;
  /** Change since the last period. `good` decides the colour, the arrow shows direction. */
  delta?: { value: string; direction: 'up' | 'down' | 'flat'; good?: boolean };
  /** Shows a severity glyph + word in the corner. The number itself stays neutral. */
  severity?: SeverityLevel;
  severityLabel?: string;
  /** 0–100: draws a thin determinate bar under the value. */
  bar?: number | null;
  barTone?: 'accent' | 'neutral' | SeverityLevel;
  /** Slot on the right for a <Sparkline>. */
  trend?: React.ReactNode;
  /** Makes the whole tile a link. */
  href?: string;
  className?: string;
}

/**
 * Stat tile: quiet label, one mono number, optional context. Replaces the per-page
 * Kpi/Stat copies. Lay tiles out with `grid grid-cols-2 gap-3 lg:grid-cols-4`.
 */
export function Kpi({
  label,
  value,
  suffix,
  hint,
  delta,
  severity,
  severityLabel,
  bar,
  barTone = 'accent',
  trend,
  href,
  className,
}: KpiProps) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-13 font-medium text-muted-foreground">{label}</p>
        {severity && <SeverityBadge level={severity}>{severityLabel}</SeverityBadge>}
      </div>
      <div className="mt-1 flex items-end justify-between gap-3">
        <p className="min-w-0 font-mono text-display font-medium text-foreground">
          {value}
          {suffix && <span className="ml-0.5 text-sm font-normal tracking-normal text-subtle-foreground">{suffix}</span>}
        </p>
        {trend && <div className="min-w-0 shrink">{trend}</div>}
      </div>
      {typeof bar === 'number' && (
        <ProgressBar value={bar} label={label} tone={barTone} size="sm" className="mt-2" />
      )}
      {(hint || delta) && (
        <p className="mt-1.5 text-xs text-subtle-foreground">
          {delta && (
            <span
              className={cn(
                'mr-1.5 font-mono font-medium',
                delta.good === undefined ? 'text-muted-foreground' : delta.good ? 'text-resolved' : 'text-high',
              )}
            >
              <span aria-hidden>{delta.direction === 'up' ? '▲' : delta.direction === 'down' ? '▼' : '–'} </span>
              <span className="sr-only">{delta.direction === 'up' ? 'up ' : delta.direction === 'down' ? 'down ' : 'no change '}</span>
              {delta.value}
            </span>
          )}
          {hint}
        </p>
      )}
    </>
  );
  const cls = cn('block min-w-0 rounded-lg border border-border bg-surface-1 p-4', className);
  if (href) {
    return (
      <Link href={href} className={cn(cls, 'card-lift hover:border-control')}>
        {body}
      </Link>
    );
  }
  return <div className={cls}>{body}</div>;
}

/** Alias — some pages called their tile `Stat`. Same component. */
export const Stat = Kpi;
