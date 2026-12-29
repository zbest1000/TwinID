import * as React from 'react';
import { Badge } from './ui/badge';
import { cn } from '../lib/utils';

/*
 * "Coming soon" and "Beta" treatments, built from the Badge primitive. Status is always
 * a word (never colour alone), and a Coming soon state always says, in one plain
 * sentence, what the user can do instead — never a disabled-looking dead end.
 */

function ClockGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden className="shrink-0">
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 3.6V6l1.6 1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** The "Coming soon" chip. `short` renders "Soon" for tight spots (nav). */
export function SoonBadge({ short, className }: { short?: boolean; className?: string }) {
  return (
    <Badge tone="neutral" glyph={false} className={cn('border border-border', className)}>
      <ClockGlyph />
      {short ? 'Soon' : 'Coming soon'}
    </Badge>
  );
}

/** The "Beta" chip. */
export function BetaBadge({ className }: { className?: string }) {
  return (
    <Badge tone="neutral" glyph={false} className={cn('border border-border', className)}>
      Beta
    </Badge>
  );
}

export const BETA_RECORDS_LINE = 'We are still verifying removal options for these sources.';

/** Badge + one line, for property and business records. */
export function BetaNote({ className, children = BETA_RECORDS_LINE }: { className?: string; children?: React.ReactNode }) {
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground', className)}>
      <BetaBadge />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * A capability that is not available yet: title, "Coming soon" badge, one sentence on
 * what it will do / what to do for now, and optionally what it will include.
 */
export function ComingSoon({
  title,
  children,
  includes,
  action,
  headingLevel = 2,
  className,
}: {
  title: string;
  /** One plain sentence. */
  children: React.ReactNode;
  /** "What it will include" — only things that are real or clearly planned. */
  includes?: React.ReactNode[];
  action?: React.ReactNode;
  headingLevel?: 2 | 3;
  className?: string;
}) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={cn('min-w-0 rounded-lg border border-border bg-surface-1 p-4', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <H className="text-sm font-semibold text-foreground">{title}</H>
        <SoonBadge />
      </div>
      <p className="mt-1.5 max-w-2xl text-13 text-muted-foreground">{children}</p>
      {includes && includes.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-subtle-foreground">What it will include</p>
          <ul className="mt-1.5 space-y-1.5">
            {includes.map((p, i) => (
              <li key={i} className="flex items-start gap-2 text-13 text-muted-foreground">
                <span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle-foreground" />
                <span className="min-w-0">{p}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {action && <div className="mt-3 flex flex-wrap gap-2">{action}</div>}
    </section>
  );
}
