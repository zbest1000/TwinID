import * as React from 'react';
import { cn } from '../../lib/utils';

/** Calm "radar" glyph — scanning without an alarming icon. */
function RadarGlyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="12" cy="12" r="8" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Designed empty state: glyph, plain headline, one supportive sentence, optional
 * action. Say what will appear here and what to do next — an empty page should read
 * as intentional, not broken. Set `bare` to drop the panel when it already sits in a Card.
 */
export function EmptyState({
  title,
  description,
  action,
  icon,
  bare,
  className,
}: {
  title: string;
  description: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  bare?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center px-4 py-10 text-center',
        !bare && 'rounded-lg border border-dashed border-border bg-surface-1',
        className,
      )}
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
        {icon ?? <RadarGlyph />}
      </div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mt-1 max-w-sm text-13 text-muted-foreground">{description}</p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
