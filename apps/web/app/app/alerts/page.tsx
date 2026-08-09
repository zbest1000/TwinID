'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Button } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Alert } from '../../../components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Select } from '../../../components/ui/select';
import { EmptyState } from '../../../components/ui/empty-state';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn } from '../../../lib/utils';

interface AlertView {
  id: string;
  alertType: string;
  severity: string;
  title: string;
  message: string | null;
  readAt: string | null;
  createdAt: string;
}

interface MonitoringRunResult {
  newFindings: number;
  alertCreated: boolean;
  nextRunAt: string;
}

type SeverityTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const SEVERITY_TONE: Record<string, SeverityTone> = {
  info: 'primary',
  warning: 'warning',
  critical: 'danger',
};

const SEVERITY_LABEL: Record<string, string> = {
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
};

type FilterMode = 'all' | 'unread';

function severityTone(severity: string): SeverityTone {
  return SEVERITY_TONE[severity] ?? 'neutral';
}

function severityLabel(severity: string): string {
  return SEVERITY_LABEL[severity] ?? severity;
}

function formatWhen(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

export default function AlertsPage() {
  const { user } = useAuth();
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<MonitoringRunResult | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>('all');

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    try {
      setAlerts(await api.get<AlertView[]>('/alerts'));
      setError(null);
    } catch (e) {
      setAlerts([]);
      setError(e instanceof ApiError ? e.message : 'Failed to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runCheck() {
    setRunning(true);
    setError(null);
    setRunResult(null);
    try {
      const result = await api.post<MonitoringRunResult>('/monitoring/run');
      setRunResult(result);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not run the weekly check.');
    } finally {
      setRunning(false);
    }
  }

  async function markRead(id: string) {
    setPending(id);
    try {
      const updated = await api.post<AlertView>(`/alerts/${id}/read`);
      setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not mark the alert read.');
    } finally {
      setPending(null);
    }
  }

  const unreadCount = useMemo(() => alerts.filter((a) => !a.readAt).length, [alerts]);
  const severityCounts = useMemo(() => {
    const counts: { critical: number; warning: number; info: number } = { critical: 0, warning: 0, info: 0 };
    for (const a of alerts) {
      if (a.severity === 'critical' || a.severity === 'warning' || a.severity === 'info') {
        counts[a.severity] += 1;
      }
    }
    return counts;
  }, [alerts]);

  const visible = useMemo(
    () => (filter === 'unread' ? alerts.filter((a) => !a.readAt) : alerts),
    [alerts, filter],
  );

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Monitoring alerts unlock once your email is confirmed.
      </Alert>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Alerts</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            TwinID checks for new exposures every week. Run a check now, or review what it has found.
          </p>
        </div>
        <Button loading={running} onClick={runCheck}>
          Run weekly check now
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {runResult && (
        <Alert tone={runResult.newFindings > 0 ? 'warning' : 'success'}>
          {runResult.newFindings > 0
            ? `Found ${runResult.newFindings} new ${runResult.newFindings === 1 ? 'exposure' : 'exposures'}.`
            : 'No new exposures this time.'}{' '}
          Next automatic check: {formatWhen(runResult.nextRunAt)}.
        </Alert>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Total alerts" value={alerts.length} />
        <Kpi label="Unread" value={unreadCount} accent={unreadCount > 0 ? 'primary' : undefined} />
        <Kpi label="Critical" value={severityCounts.critical} accent={severityCounts.critical > 0 ? 'danger' : undefined} />
        <Kpi label="Warning" value={severityCounts.warning} accent={severityCounts.warning > 0 ? 'warning' : undefined} />
      </div>

      {/* Main grid */}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Alert feed</CardTitle>
              <Select
                aria-label="Filter alerts"
                value={filter}
                onChange={(e) => setFilter(e.target.value as FilterMode)}
              >
                <option value="all">All ({alerts.length})</option>
                <option value="unread">Unread ({unreadCount})</option>
              </Select>
            </div>
            <CardDescription>Most recent first. Severity is colour-coded.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="px-4 pb-4">
                <LoadingRows variant="list" />
              </div>
            ) : visible.length === 0 ? (
              <div className="px-4 pb-4">
                <EmptyState
                  title={
                    filter === 'unread' && alerts.length > 0
                      ? 'You are all caught up'
                      : 'No alerts yet'
                  }
                  description={
                    filter === 'unread' && alerts.length > 0
                      ? 'Every alert has been read. New exposures will appear here as soon as they turn up.'
                      : 'TwinID checks weekly for new exposures. When something new turns up, it shows up here.'
                  }
                  action={
                    filter === 'unread' && alerts.length > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => setFilter('all')}>
                        Show all alerts
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {visible.map((a) => {
                  const unread = !a.readAt;
                  return (
                    <li
                      key={a.id}
                      className={cn(
                        'row-hover flex items-start gap-3 px-4 py-3 hover:bg-muted/60',
                        unread && 'bg-primary/5',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                          unread ? 'bg-primary' : 'bg-transparent',
                        )}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={severityTone(a.severity)}>{severityLabel(a.severity)}</Badge>
                          {unread && (
                            <Badge tone="primary" glyph={false}>
                              New
                            </Badge>
                          )}
                          <p className="min-w-0 truncate text-sm font-medium">{a.title}</p>
                        </div>
                        {a.message && (
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{a.message}</p>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">{formatWhen(a.createdAt)}</p>
                      </div>
                      {unread && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={pending === a.id}
                          onClick={() => markRead(a.id)}
                        >
                          Mark read
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>By severity</CardTitle>
            <CardDescription>How your alerts break down.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y divide-border border-t border-border">
              <SeverityRow label="Critical" tone="danger" count={severityCounts.critical} />
              <SeverityRow label="Warning" tone="warning" count={severityCounts.warning} />
              <SeverityRow label="Info" tone="primary" count={severityCounts.info} />
            </ul>
            <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
              <span className="text-sm text-muted-foreground">Unread</span>
              <Badge tone={unreadCount > 0 ? 'primary' : 'neutral'} glyph={false}>
                {unreadCount}
              </Badge>
            </div>
            <p className="px-4 pb-4 pt-2 text-xs text-muted-foreground">
              TwinID runs an automatic check every week. Run one manually anytime with the button above.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  accent,
}: {
  label: string;
  value: number | string;
  accent?: 'primary' | 'danger' | 'warning';
}) {
  const accentColor =
    accent === 'danger'
      ? 'text-destructive'
      : accent === 'warning'
        ? 'text-warning-foreground'
        : accent === 'primary'
          ? 'text-primary'
          : '';
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums tracking-tight', accentColor)}>{value}</p>
    </div>
  );
}

function SeverityRow({
  label,
  tone,
  count,
}: {
  label: string;
  tone: SeverityTone;
  count: number;
}) {
  return (
    <li className="flex items-center justify-between gap-2 px-4 py-3">
      <Badge tone={tone}>{label}</Badge>
      <span className="text-sm font-medium tabular-nums">{count}</span>
    </li>
  );
}
