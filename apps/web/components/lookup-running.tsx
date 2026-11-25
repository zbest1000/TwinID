'use client';

import * as React from 'react';
import { Button, Spinner } from './ui/button';

function useElapsed(startedAt: number | null | undefined, live: boolean): string | null {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!live || !startedAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live, startedAt]);
  if (!startedAt) return null;
  const s = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Shown while a background lookup runs (or after we stopped polling it). It makes the
 * key promise explicit — the lookup continues server-side if you leave the page — and
 * offers the only thing that stops it. No looping decoration: the sanctioned spinner
 * shows only while we are actively checking.
 */
export function LookupRunning({
  label,
  detail,
  startedAt,
  stalled,
  onCancel,
  onResume,
}: {
  label: string;
  /** One line under the label (what is being checked). */
  detail?: string;
  startedAt?: number | null;
  /** We stopped polling after the ceiling; the job may still finish. */
  stalled?: boolean;
  onCancel: () => void;
  onResume?: () => void;
}) {
  const elapsed = useElapsed(startedAt, !stalled);
  return (
    <section
      aria-live="polite"
      aria-busy={!stalled}
      className="flex flex-wrap items-start gap-x-3 gap-y-3 rounded-lg border border-border bg-surface-1 px-4 py-3.5"
    >
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-primary">
        {stalled ? (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="text-muted-foreground">
            <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.6V8l2.2 1.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        ) : (
          <Spinner />
        )}
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium text-foreground">
          {stalled ? 'This is taking longer than usual' : label}
          {elapsed && !stalled && (
            <span className="ml-2 font-mono text-xs font-normal tabular-nums text-subtle-foreground">{elapsed}</span>
          )}
        </p>
        <p className="mt-0.5 text-13 text-muted-foreground">
          {stalled
            ? 'We paused checking after 5 minutes so this page is not polling forever. The lookup may still finish on our side.'
            : (detail ?? 'It keeps running if you leave this page. Come back any time. Only Cancel stops it.')}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {stalled && onResume && (
          <Button size="sm" variant="outline" onClick={onResume}>
            Check again
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel lookup
        </Button>
      </div>
    </section>
  );
}
