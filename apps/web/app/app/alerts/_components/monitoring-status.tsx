'use client';

import * as React from 'react';
import type { MonitoringRuleView, ScanJobView } from '../../../../lib/api';
import { ProgressBar } from '../../../../components/ui/progress-bar';
import { Skeleton } from '../../../../components/ui/skeleton';
import { Button } from '../../../../components/ui/button';

const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function fmt(iso: string | null | undefined, withTime = false): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return (withTime ? dateTimeFmt : dateFmt).format(d);
}

function Fact({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono text-13 tabular-nums text-foreground">{value}</dd>
      {hint && <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/**
 * The monitoring schedule (GET /monitoring) and, while "Check now" runs, the REAL
 * progress of the scan it started (GET /discover/jobs/:id). No timer-driven bars.
 */
export function MonitoringStatus({
  rule,
  ruleError,
  onRetryRule,
  running,
  job,
}: {
  rule: MonitoringRuleView | null;
  ruleError: string | null;
  onRetryRule: () => void;
  running: boolean;
  job: ScanJobView | null;
}) {
  const progress = job?.progress ?? null;
  return (
    <section aria-label="Monitoring schedule" className="rounded-lg border border-border bg-surface-1">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4 px-4 py-3.5">
        <div className="flex min-w-0 basis-full items-start gap-2.5 sm:basis-auto sm:pr-2">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="mt-0.5 shrink-0 text-muted-foreground">
            <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 4.6V8l2.2 1.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              {rule === null && !ruleError
                ? 'Weekly monitoring'
                : rule?.enabled === false
                  ? 'Weekly monitoring is paused'
                  : 'Weekly monitoring is on'}
            </p>
            <p className="text-13 text-muted-foreground">We re-check your sources and email you only when something changes.</p>
          </div>
        </div>

        {ruleError ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 text-13 text-muted-foreground">
            <span>We could not load the schedule. {ruleError}</span>
            <Button size="sm" variant="outline" onClick={onRetryRule}>
              Try again
            </Button>
          </div>
        ) : rule === null ? (
          <div className="flex flex-1 justify-end gap-6" aria-hidden>
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-28" />
          </div>
        ) : (
          <dl className="grid min-w-0 sm:ml-auto grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap">
            <Fact
              label="Next automatic scan"
              value={rule.enabled ? (fmt(rule.nextRunAt) ?? 'Not scheduled') : 'Paused'}
            />
            <Fact label="Last run" value={fmt(rule.lastRunAt, true) ?? 'Not yet'} />
          </dl>
        )}
      </div>

      {rule?.lastError && !running && (
        <div className="flex items-start gap-2.5 border-t border-border px-4 py-3 text-13">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden className="mt-0.5 shrink-0 text-high">
            <path d="M8 1.8l6.8 11.8H1.2z" fill="currentColor" />
          </svg>
          <p className="min-w-0 text-muted-foreground">
            <span className="font-medium text-foreground">The last run did not finish.</span> {rule.lastError}
            {rule.consecutiveFailures && rule.consecutiveFailures > 1
              ? ` This has happened ${rule.consecutiveFailures} times in a row.`
              : ''}{' '}
            We try again at the next scheduled time, or you can check now.
          </p>
        </div>
      )}

      {running && (
        <div className="border-t border-border px-4 py-3" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-13">
            <p className="text-foreground">
              {progress && progress.total > 0
                ? progress.currentSource
                  ? `Checking ${progress.currentSource}`
                  : 'Checking your sources'
                : 'Starting the check'}
            </p>
            {progress && progress.total > 0 && (
              <p className="font-mono text-xs tabular-nums text-muted-foreground">
                {progress.checked} of {progress.total} sources · {progress.found} found
              </p>
            )}
          </div>
          {progress && progress.total > 0 ? (
            <ProgressBar
              className="mt-2"
              value={progress.checked}
              max={progress.total}
              label="Monitoring check progress"
              valueText={`${progress.checked} of ${progress.total} sources checked`}
            />
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">This usually takes under a minute. You can leave this page.</p>
          )}
        </div>
      )}
    </section>
  );
}
