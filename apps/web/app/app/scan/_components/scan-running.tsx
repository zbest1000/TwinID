'use client';

import { useEffect, useRef, useState } from 'react';
import type { ScanJobView, ScanProgress } from '../../../../lib/api';
import { Alert, Button, Card, ProgressBar } from '../../../../components/ui';
import { fmtTime, plural } from '../../_components/format';

/**
 * Throttled screen-reader announcement: speaks at most every 15s (plus on the first
 * real count), so a fast scan does not flood the live region.
 */
function useThrottledAnnouncement(text: string, everyMs = 15_000) {
  const [spoken, setSpoken] = useState('');
  const last = useRef(0);
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    const now = Date.now();
    if (now - last.current >= everyMs) {
      last.current = now;
      setSpoken(text);
      return;
    }
    const t = setTimeout(() => {
      last.current = Date.now();
      setSpoken(latest.current);
    }, everyMs - (now - last.current));
    return () => clearTimeout(t);
  }, [text, everyMs]);
  return spoken;
}

export function ScanRunning({
  job,
  progress,
  queued,
  stalled,
  error,
  onResume,
}: {
  job: ScanJobView | null;
  progress: ScanProgress | null;
  queued: boolean;
  stalled: boolean;
  error: string | null;
  onResume: () => void;
}) {
  const total = progress?.total ?? 0;
  const checked = Math.min(progress?.checked ?? 0, total || Infinity);
  const found = progress?.found ?? 0;
  const known = total > 0;

  const announcement = useThrottledAnnouncement(
    known ? `${checked} of ${total} sources checked. ${plural(found, 'new finding')} so far.` : 'Scan is starting.',
  );

  return (
    <div className="space-y-4">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <ProgressBar
        value={known ? checked : 0}
        max={known ? total : 1}
        size="lg"
        label="Scan progress"
        valueText={known ? `${checked} of ${total} sources checked` : 'Preparing the list of sources'}
      />

      {stalled && error && (
        <Alert
          tone="warning"
          title="Progress has paused"
          action={
            <Button variant="outline" size="sm" onClick={onResume}>
              Check again
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      <Card>
        <dl className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-4 py-3.5">
            <dt className="text-13 text-muted-foreground">Sources checked</dt>
            <dd className="mt-1 font-mono text-display font-medium tabular-nums text-foreground">
              {known ? checked : '—'}
              {known && <span className="ml-1 text-sm font-normal text-subtle-foreground">of {total}</span>}
            </dd>
          </div>
          <div className="px-4 py-3.5">
            <dt className="text-13 text-muted-foreground">New findings so far</dt>
            <dd className="mt-1 font-mono text-display font-medium tabular-nums text-foreground">{known ? found : '—'}</dd>
          </div>
          <div className="min-w-0 px-4 py-3.5">
            <dt className="text-13 text-muted-foreground">{queued || !known ? 'Status' : 'Checking now'}</dt>
            <dd className="mt-1 truncate text-base font-medium text-foreground sm:mt-2.5">
              {queued
                ? 'Waiting for a free slot'
                : !known
                  ? 'Preparing the list of sources'
                  : progress?.currentSource
                    ? progress.currentSource
                    : checked >= total
                      ? 'Saving results'
                      : 'Between sources'}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-subtle-foreground">
          <span>
            Started <span className="font-mono tabular-nums">{fmtTime(job?.startedAt)}</span>
          </span>
          <span>Counts are real source checks, not a timer.</span>
        </div>
      </Card>

      <p className="text-13 text-muted-foreground">
        You can leave this page or close the tab; the scan keeps running and the dashboard shows its progress. A source that
        does not answer is listed in the summary instead of being skipped silently.
      </p>
    </div>
  );
}
