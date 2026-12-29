'use client';

import * as React from 'react';
import { ApiError } from '../../../../lib/api';
import { Alert } from '../../../../components/ui/alert';
import { Button } from '../../../../components/ui/button';

// ── Data loading ───────────────────────────────────────────────────────────────

export interface Resource<T> {
  data: T | null;
  error: string | null;
  /** True only while there is nothing to show yet (first load or retry after error). */
  loading: boolean;
  /** True during any request, including silent background refreshes. */
  refreshing: boolean;
  loadedAt: number | null;
  reload: (opts?: { silent?: boolean }) => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

export function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

/**
 * One independent request per admin section, so a failure in one tab never blanks
 * the others. Loads the first time `enabled` becomes true; `reload({silent})` keeps
 * the current data on screen while refreshing.
 */
export function useResource<T>(fetcher: () => Promise<T>, enabled: boolean, failMessage: string): Resource<T> {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [loadedAt, setLoadedAt] = React.useState<number | null>(null);
  const fetcherRef = React.useRef(fetcher);
  fetcherRef.current = fetcher;
  const reqId = React.useRef(0);
  const started = React.useRef(false);

  const reload = React.useCallback(
    async (opts?: { silent?: boolean }) => {
      const id = ++reqId.current;
      setRefreshing(true);
      if (!opts?.silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const next = await fetcherRef.current();
        if (id !== reqId.current) return;
        setData(next);
        setError(null);
        setLoadedAt(Date.now());
      } catch (e) {
        if (id !== reqId.current) return;
        setError(errorMessage(e, failMessage));
      } finally {
        if (id === reqId.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [failMessage],
  );

  React.useEffect(() => {
    if (enabled && !started.current) {
      started.current = true;
      void reload();
    }
  }, [enabled, reload]);

  return { data, error, loading: loading || (enabled && !started.current), refreshing, loadedAt, reload, setData };
}

/** Error state for a section: says what failed and offers a retry. Never shows zeros. */
export function SectionError({ what, message, onRetry }: { what: string; message: string; onRetry: () => void }) {
  return (
    <Alert
      tone="error"
      title={`Could not load ${what}`}
      action={
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {message}
    </Alert>
  );
}

// ── Formatting ─────────────────────────────────────────────────────────────────

const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDateTime(ts: string | number | null | undefined): string {
  if (ts === null || ts === undefined) return '—';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : dateTimeFmt.format(d);
}

export function formatRelative(ts: string | number | null | undefined, now = Date.now()): string {
  if (ts === null || ts === undefined) return '—';
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return formatDateTime(ts);
}

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const rs = Math.round(s % 60);
  if (m < 60) return `${m}m ${String(rs).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, '0')}m`;
}

export function hostOf(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function humanize(s: string): string {
  const t = s.replace(/[_-]+/g, ' ').trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : s;
}

/** Re-render on an interval so relative times stay honest. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** Small, quiet "Updated 2 min ago · Refresh" line used in tab toolbars. */
export function UpdatedLine({
  loadedAt,
  refreshing,
  onRefresh,
  now,
}: {
  loadedAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  now: number;
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-subtle-foreground">
      <span aria-live="polite">{refreshing ? 'Refreshing…' : loadedAt ? `Updated ${formatRelative(loadedAt, now)}` : ''}</span>
      <Button size="sm" variant="ghost" onClick={onRefresh} disabled={refreshing}>
        Refresh
      </Button>
    </div>
  );
}
