import * as React from 'react';
import { cn } from '../../../../lib/utils';

/** One plan in the comparison. `current` marks the plan you are on (word + rule, not colour alone). */
export function PlanCard({
  name,
  price,
  cadence,
  current,
  currentLabel = 'Your plan',
  summary,
  points,
  action,
  className,
}: {
  name: string;
  price: string;
  cadence: string;
  current?: boolean;
  currentLabel?: string;
  summary: React.ReactNode;
  points: React.ReactNode[];
  action: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={`${name} plan${current ? ` (${currentLabel.toLowerCase()})` : ''}`}
      className={cn(
        'flex min-w-0 flex-col rounded-lg border bg-surface-1 p-4',
        current ? 'border-control' : 'border-border',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">{name}</h3>
        {current && (
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 text-xs font-medium leading-[18px] text-foreground">
            <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden>
              <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {currentLabel}
          </span>
        )}
      </div>
      <p className="mt-2 font-mono text-display font-medium tabular-nums text-foreground">
        {price}
        <span className="ml-1 font-sans text-sm font-normal tracking-normal text-subtle-foreground">{cadence}</span>
      </p>
      <p className="mt-1 text-13 text-muted-foreground">{summary}</p>
      <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
        {points.map((p, i) => (
          <li key={i} className="flex items-start gap-2 text-13 text-foreground">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="mt-1 shrink-0 text-muted-foreground">
              <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="min-w-0">{p}</span>
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-4">{action}</div>
    </section>
  );
}
