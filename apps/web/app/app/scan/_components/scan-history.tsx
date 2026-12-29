'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type ScanJobRow, type ScanResultSummary } from '../../../../lib/api';
import { Alert, Badge, Button, Card, CardHeader, CardTitle, EmptyState, Skeleton } from '../../../../components/ui';
import { fmtDay, fmtDuration, fmtTime } from '../../_components/format';

interface Row {
  id: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdBy: string | null;
  summary: ScanResultSummary | null;
  checked: number | null;
  total: number | null;
}

function parse(row: ScanJobRow): Row {
  let summary: ScanResultSummary | null = null;
  let checked: number | null = null;
  let total: number | null = null;
  if (row.resultJson) {
    try {
      const doc = JSON.parse(row.resultJson) as { summary?: ScanResultSummary | null; progress?: { checked?: number; total?: number } };
      summary = doc?.summary ?? null;
      if (doc?.progress && typeof doc.progress.total === 'number' && doc.progress.total > 0) {
        checked = Number(doc.progress.checked) || 0;
        total = doc.progress.total;
      }
    } catch {
      /* unreadable row: show what we have */
    }
  }
  return {
    id: row.id,
    status: row.status,
    startedAt: row.startedAt ?? row.createdAt,
    finishedAt: row.completedAt,
    createdBy: row.createdBy,
    summary,
    checked,
    total,
  };
}

function StatusBadge({ row }: { row: Row }) {
  if (row.status === 'completed' && row.summary?.partial) return <Badge tone="warning">Partial</Badge>;
  switch (row.status) {
    case 'completed':
      return <Badge tone="success">Completed</Badge>;
    case 'failed':
      return <Badge tone="danger">Failed</Badge>;
    case 'cancelled':
      return <Badge>Cancelled</Badge>;
    case 'running':
    case 'queued':
      return <Badge tone="primary">{row.status === 'queued' ? 'Queued' : 'Running'}</Badge>;
    default:
      return <Badge>{row.status}</Badge>;
  }
}

/** Recent scans: date, how it ended, what it found. */
export function ScanHistory({ refreshKey, limit = 8 }: { refreshKey?: string | number; limit?: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<ScanJobRow[]>('/discover/jobs');
      const list = (Array.isArray(data) ? data : [])
        .filter((r) => r.jobType === 'discovery')
        .sort((a, b) => (b.startedAt ?? b.createdAt).localeCompare(a.startedAt ?? a.createdAt))
        .map(parse);
      setRows(list);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Scan history could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const shown = rows?.slice(0, limit) ?? [];

  return (
    <Card>
      <CardHeader
        action={
          rows && rows.length > limit ? (
            <span className="font-mono text-xs text-subtle-foreground">
              latest {limit} of {rows.length}
            </span>
          ) : undefined
        }
      >
        <CardTitle variant="label">Recent scans</CardTitle>
      </CardHeader>
      {error && !rows ? (
        <div className="px-4 pb-4">
          <Alert
            tone="error"
            title="Scan history did not load"
            action={
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            }
          >
            {error}
          </Alert>
        </div>
      ) : !rows ? (
        <div role="status" aria-busy="true" className="space-y-3 px-4 pb-4">
          <span className="sr-only">Loading scan history…</span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-4">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="ml-auto h-4 w-16" />
            </div>
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState bare title="No scans yet" description="Your first scan will be listed here with what it found." />
      ) : (
        <>
          <div
            aria-hidden
            className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)] gap-3 border-t border-border px-4 py-2 text-xs text-subtle-foreground sm:grid"
          >
            <span>Started</span>
            <span>Result</span>
            <span className="text-right">New findings</span>
            <span className="text-right">Took</span>
          </div>
          <ul className="divide-y divide-border border-t border-border">
            {shown.map((r) => (
              <li
                key={r.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)]"
              >
                <span className="min-w-0">
                  <span className="font-mono tabular-nums text-foreground">{fmtDay(r.startedAt)}</span>{' '}
                  <span className="font-mono tabular-nums text-subtle-foreground">{fmtTime(r.startedAt)}</span>
                  {r.createdBy && r.createdBy !== 'user' && (
                    <span className="ml-2 text-xs text-subtle-foreground">automatic</span>
                  )}
                </span>
                <span className="justify-self-end sm:justify-self-start">
                  <StatusBadge row={r} />
                </span>
                <span className="text-13 text-muted-foreground sm:text-right">
                  {r.summary ? (
                    <>
                      <span className="font-mono tabular-nums text-foreground">{r.summary.found}</span>
                      <span className="sm:hidden"> new findings</span>
                      {r.summary.reappeared > 0 && (
                        <span className="ml-1.5 text-xs text-subtle-foreground">+{r.summary.reappeared} back</span>
                      )}
                    </>
                  ) : r.checked !== null && r.total !== null && r.status !== 'completed' ? (
                    <span className="font-mono tabular-nums text-xs">
                      {r.checked} of {r.total} checked
                    </span>
                  ) : (
                    <span className="text-subtle-foreground" title="This scan did not record a summary">
                      —
                    </span>
                  )}
                </span>
                <span className="justify-self-end font-mono text-xs tabular-nums text-subtle-foreground">
                  {r.finishedAt ? fmtDuration(r.startedAt, r.finishedAt) : '—'}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
