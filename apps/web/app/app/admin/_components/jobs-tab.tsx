'use client';

import * as React from 'react';
import type { AdminJob } from '../../../../lib/api';
import { Badge } from '../../../../components/ui/badge';
import { Card } from '../../../../components/ui/card';
import { Switch } from '../../../../components/ui/switch';
import { Segmented } from '../../../../components/ui/tabs';
import { ProgressBar } from '../../../../components/ui/progress-bar';
import { EmptyState } from '../../../../components/ui/empty-state';
import { LoadingRows } from '../../../../components/ui/skeleton';
import { Table, THead, TBody, TR, TH, TD } from '../../../../components/ui/table';
import { SectionError, UpdatedLine, formatDateTime, formatDuration, formatRelative, humanize, useNow, type Resource } from './shared';

const REFRESH_MS = 10_000;

type StatusFilter = 'all' | 'active' | 'failed' | 'completed' | 'cancelled';

function JobStatus({ status }: { status: string }) {
  switch (status) {
    case 'completed':
      return <Badge tone="success">Completed</Badge>;
    case 'failed':
      return <Badge tone="danger">Failed</Badge>;
    case 'running':
      return (
        <Badge tone="primary" glyph={false}>
          <span aria-hidden className="text-[9px]">●</span>
          Running
        </Badge>
      );
    case 'queued':
      return (
        <Badge tone="neutral" glyph={false}>
          <span aria-hidden className="text-[9px]">○</span>
          Queued
        </Badge>
      );
    case 'cancelled':
      return (
        <Badge tone="neutral" glyph={false}>
          <span aria-hidden className="text-[9px]">–</span>
          Cancelled
        </Badge>
      );
    default:
      return <Badge tone="neutral">{humanize(status)}</Badge>;
  }
}

/** Only the progress counts are read from resultJson — the rest can hold personal data. */
function progressOf(job: AdminJob): { checked: number; total: number } | null {
  if (!job.resultJson) return null;
  try {
    const p = (JSON.parse(job.resultJson) as { progress?: { checked?: unknown; total?: unknown } }).progress;
    if (p && typeof p.checked === 'number' && typeof p.total === 'number' && p.total > 0) {
      return { checked: p.checked, total: p.total };
    }
  } catch {
    /* not JSON — ignore */
  }
  return null;
}

function durationOf(job: AdminJob, now: number): number | null {
  if (!job.startedAt) return null;
  const start = new Date(job.startedAt).getTime();
  const end = job.completedAt ? new Date(job.completedAt).getTime() : job.status === 'running' ? now : null;
  return end === null ? null : end - start;
}

const JOB_TYPE: Record<string, string> = {
  discovery: 'Full scan',
  phone_lookup: 'Phone lookup',
  email_accounts: 'Email account lookup',
};

export function JobsTab({ jobs }: { jobs: Resource<AdminJob[]> }) {
  const now = useNow(5_000);
  const [auto, setAuto] = React.useState(false);
  const [filter, setFilter] = React.useState<StatusFilter>('all');
  const { reload } = jobs;

  React.useEffect(() => {
    if (!auto) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void reload({ silent: true });
    };
    const t = setInterval(tick, REFRESH_MS);
    return () => clearInterval(t);
  }, [auto, reload]);

  const list = jobs.data ?? [];
  const counts = React.useMemo(() => {
    const c = { active: 0, failed: 0, completed: 0, cancelled: 0 };
    for (const j of list) {
      if (j.status === 'running' || j.status === 'queued') c.active++;
      else if (j.status in c) c[j.status as keyof typeof c]++;
    }
    return c;
  }, [list]);
  const filtered = list.filter((j) =>
    filter === 'all' ? true : filter === 'active' ? j.status === 'running' || j.status === 'queued' : j.status === filter,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-13 text-muted-foreground">Latest 50 scan and lookup jobs across all accounts.</p>
        <div className="flex items-center gap-1">
          <label className="flex items-center text-xs text-muted-foreground">
            <Switch checked={auto} onCheckedChange={setAuto} aria-label="Auto-refresh every 10 seconds" />
            <span aria-hidden>Auto-refresh (10 s)</span>
          </label>
          <UpdatedLine loadedAt={jobs.loadedAt} refreshing={jobs.refreshing} onRefresh={() => void jobs.reload({ silent: !!jobs.data })} now={now} />
        </div>
      </div>

      {jobs.error && !jobs.data ? (
        <SectionError what="jobs" message={jobs.error} onRetry={() => void jobs.reload()} />
      ) : (
        <>
          {jobs.error && (
            <p role="alert" className="text-xs text-critical">
              Refresh failed: {jobs.error} Showing the last loaded list.
            </p>
          )}
          {jobs.data && (
            <Segmented
              label="Filter jobs by status"
              value={filter}
              onChange={setFilter}
              items={[
                { value: 'all', label: 'All', count: list.length },
                { value: 'active', label: 'Running or queued', count: counts.active },
                { value: 'failed', label: 'Failed', count: counts.failed },
                { value: 'completed', label: 'Completed', count: counts.completed },
                { value: 'cancelled', label: 'Cancelled', count: counts.cancelled },
              ]}
            />
          )}
          <Card>
            {jobs.loading || !jobs.data ? (
              <div className="p-4">
                <LoadingRows variant="table" rows={8} />
              </div>
            ) : list.length === 0 ? (
              <EmptyState bare title="No jobs yet" description="Jobs appear here when anyone runs a scan or a lookup." />
            ) : filtered.length === 0 ? (
              <EmptyState bare title="No jobs with this status" description="Pick another filter to see the rest of the recent jobs." />
            ) : (
              <>
                <ul className="divide-y divide-border md:hidden">
                  {filtered.map((j) => {
                    const p = progressOf(j);
                    return (
                      <li key={j.id} className="space-y-1.5 px-4 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="truncate text-sm font-medium text-foreground">{JOB_TYPE[j.jobType] ?? humanize(j.jobType)}</p>
                          <JobStatus status={j.status} />
                        </div>
                        <p className="font-mono text-xs text-muted-foreground">
                          {formatRelative(j.startedAt ?? j.createdAt, now)} · {formatDuration(durationOf(j, now))}
                          {p && ` · ${p.checked}/${p.total} sources`}
                        </p>
                        {j.errorMessage && <p className="text-xs text-critical [overflow-wrap:anywhere]">{j.errorMessage}</p>}
                      </li>
                    );
                  })}
                </ul>
                <div className="hidden md:block">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Job</TH>
                        <TH>Status</TH>
                        <TH className="w-48">Progress</TH>
                        <TH numeric>Duration</TH>
                        <TH>Started</TH>
                        <TH>By</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {filtered.map((j) => {
                        const p = progressOf(j);
                        return (
                          <TR key={j.id} className="hover:bg-surface-2/50">
                            <TD className="py-2">
                              <p className="font-medium text-foreground">{JOB_TYPE[j.jobType] ?? humanize(j.jobType)}</p>
                              <p className="font-mono text-2xs text-subtle-foreground" title={j.id}>
                                {j.id.slice(0, 8)}
                              </p>
                            </TD>
                            <TD className="py-2">
                              <JobStatus status={j.status} />
                              {j.errorMessage && (
                                <p className="mt-0.5 max-w-[16rem] truncate text-xs text-critical" title={j.errorMessage}>
                                  {j.errorMessage}
                                </p>
                              )}
                            </TD>
                            <TD>
                              {p ? (
                                <div className="flex items-center gap-2">
                                  <ProgressBar
                                    value={p.checked}
                                    max={p.total}
                                    size="sm"
                                    tone={j.status === 'running' ? 'accent' : 'neutral'}
                                    label={`Progress for job ${j.id.slice(0, 8)}`}
                                    valueText={`${p.checked} of ${p.total} sources checked`}
                                  />
                                  <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                                    {p.checked}/{p.total}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-xs text-subtle-foreground">—</span>
                              )}
                            </TD>
                            <TD numeric className="text-muted-foreground">
                              {formatDuration(durationOf(j, now))}
                            </TD>
                            <TD className="whitespace-nowrap text-xs text-muted-foreground" title={formatDateTime(j.startedAt ?? j.createdAt)}>
                              {formatRelative(j.startedAt ?? j.createdAt, now)}
                            </TD>
                            <TD className="text-xs text-muted-foreground">{humanize(j.createdBy)}</TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
