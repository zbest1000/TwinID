'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  DATA_CHANGED_EVENT,
  monitoringApi,
  scanApi,
  type AlertItem,
  type MonitoringRuleView,
  type ScanJobView,
} from '../../../lib/api';
import {
  Alert,
  Button,
  EmptyState,
  LoadingRows,
  PageHeader,
  Segmented,
  useToast,
} from '../../../components/ui';
import { AlertRow, groupByDay } from './_components/alert-feed';
import { MonitoringStatus } from './_components/monitoring-status';
import { VerifyGate } from './_components/verify-gate';

type Filter = 'unread' | 'all';

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function errText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

export default function AlertsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [alerts, setAlerts] = useState<AlertItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rule, setRule] = useState<MonitoringRuleView | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('unread');
  const [filterTouched, setFilterTouched] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const [running, setRunning] = useState(false);
  const [job, setJob] = useState<ScanJobView | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const loadAlerts = useCallback(async () => {
    try {
      const list = await monitoringApi.alerts();
      if (!mounted.current) return;
      setAlerts(list);
      setLoadError(null);
    } catch (e) {
      if (!mounted.current) return;
      setLoadError(errText(e, 'We could not load your alerts.'));
    }
  }, []);

  const loadRule = useCallback(async () => {
    setRuleError(null);
    try {
      const r = await monitoringApi.rule();
      if (mounted.current) setRule(r);
    } catch (e) {
      if (mounted.current) setRuleError(errText(e, 'Check your connection.'));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (user.emailVerified) {
      void loadAlerts();
      void loadRule();
    }
    const onChanged = () => {
      if (user.emailVerified) void loadAlerts();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => {
      mounted.current = false;
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [user.emailVerified, loadAlerts, loadRule]);

  // Default to "Unread" only when there is something unread; otherwise show everything.
  const unreadCount = useMemo(() => (alerts ?? []).filter((a) => !a.readAt).length, [alerts]);
  useEffect(() => {
    if (alerts && !filterTouched) setFilter(unreadCount > 0 ? 'unread' : 'all');
  }, [alerts, unreadCount, filterTouched]);

  const visible = useMemo(
    () => (alerts ?? []).filter((a) => (filter === 'unread' ? !a.readAt : true)),
    [alerts, filter],
  );
  const groups = useMemo(() => groupByDay(visible), [visible]);

  function setBusy(id: string, on: boolean) {
    setPending((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  async function markRead(a: AlertItem, quiet = false) {
    if (a.readAt) return;
    setBusy(a.id, true);
    try {
      const updated = await monitoringApi.markRead(a.id);
      setAlerts((prev) => prev?.map((x) => (x.id === a.id ? { ...x, ...updated } : x)) ?? prev);
    } catch (e) {
      if (!quiet) toast({ tone: 'error', title: 'Could not mark that alert read', description: errText(e, 'Try again.') });
    } finally {
      setBusy(a.id, false);
    }
  }

  // No bulk endpoint: loop the per-alert one, then report what actually changed.
  async function markAllRead() {
    const unread = (alerts ?? []).filter((a) => !a.readAt);
    if (unread.length === 0) return;
    setMarkingAll(true);
    const results = await Promise.allSettled(unread.map((a) => monitoringApi.markRead(a.id)));
    const updated = new Map<string, AlertItem>();
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') updated.set(unread[i]!.id, r.value);
    });
    setAlerts((prev) => prev?.map((x) => (updated.has(x.id) ? { ...x, ...updated.get(x.id)! } : x)) ?? prev);
    setMarkingAll(false);
    const failed = unread.length - updated.size;
    if (failed === 0) {
      toast({ tone: 'success', title: `Marked ${updated.size} ${updated.size === 1 ? 'alert' : 'alerts'} read` });
    } else {
      toast({
        tone: 'error',
        title: `${failed} of ${unread.length} alerts are still unread`,
        description: 'We could not reach TwinID for those. Try again.',
      });
    }
  }

  // Follow a scan job's real progress until it ends.
  const followJob = useCallback(async (id: string): Promise<ScanJobView | null> => {
    for (;;) {
      if (!mounted.current) return null;
      try {
        const v = await scanApi.status(id);
        if (!mounted.current) return null;
        setJob(v);
        if (TERMINAL.has(v.status)) return v;
      } catch {
        return null;
      }
      await new Promise<void>((r) => {
        pollRef.current = setTimeout(r, 1500);
      });
    }
  }, []);

  async function checkNow() {
    setRunning(true);
    setJob(null);
    let done = false;
    // POST /monitoring/run is synchronous; while it runs, find its job row and show progress.
    const watcher = (async () => {
      for (let i = 0; i < 20 && !done && mounted.current; i++) {
        await new Promise<void>((r) => {
          pollRef.current = setTimeout(r, i === 0 ? 400 : 1000);
        });
        if (done) return;
        try {
          const jobs = await monitoringApi.jobs();
          const live = jobs.find((j) => j.jobType === 'discovery' && !TERMINAL.has(j.status));
          if (live) {
            while (!done && mounted.current) {
              const v = await scanApi.status(live.id).catch(() => null);
              if (!v || done) return;
              setJob(v);
              if (TERMINAL.has(v.status)) return;
              await new Promise<void>((r) => {
                pollRef.current = setTimeout(r, 1000);
              });
            }
            return;
          }
        } catch {
          /* progress is a nicety; the run result still arrives */
        }
      }
    })();

    try {
      const result = await monitoringApi.run();
      done = true;
      const n = result.newFindings;
      toast(
        n > 0
          ? {
              tone: 'info',
              title: `${n} new ${n === 1 ? 'result' : 'results'} found`,
              description: 'Review them to decide which are you. We added an alert below.',
            }
          : { tone: 'success', title: 'Check finished. Nothing new.', description: 'We will check again automatically.' },
      );
    } catch (e) {
      done = true;
      if (e instanceof ApiError && e.code === 'scan_in_progress') {
        const details = e.details as { jobId?: string } | undefined;
        toast({ tone: 'info', title: 'A scan is already running', description: 'We are showing its progress. Alerts update when it finishes.' });
        if (details?.jobId) {
          await followJob(details.jobId);
        }
      } else {
        toast({ tone: 'error', title: 'The check did not run', description: errText(e, 'Try again in a minute.') });
      }
    } finally {
      await watcher.catch(() => undefined);
      if (mounted.current) {
        setRunning(false);
        setJob(null);
        void loadAlerts();
        void loadRule();
      }
    }
  }

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Alerts" description="What changed since we last checked your sources." />
        <VerifyGate feature="alerts" reason="Alerts come from scans of your profile, which need a confirmed email." />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Alerts"
        description="What changed since we last checked your sources. Newest first."
        actions={
          <>
            {unreadCount > 0 && (
              <Button variant="outline" onClick={markAllRead} loading={markingAll} disabled={running}>
                Mark all read
              </Button>
            )}
            <Button onClick={checkNow} loading={running}>
              {running ? 'Checking…' : 'Check now'}
            </Button>
          </>
        }
      />

      <MonitoringStatus rule={rule} ruleError={ruleError} onRetryRule={loadRule} running={running} job={job} />

      {loadError && alerts === null ? (
        <Alert
          tone="error"
          title="We could not load your alerts"
          action={
            <Button size="sm" variant="outline" onClick={() => void loadAlerts()}>
              Try again
            </Button>
          }
        >
          {loadError}
        </Alert>
      ) : alerts === null ? (
        <div className="rounded-lg border border-border bg-surface-1 p-4">
          <LoadingRows variant="list" rows={4} />
        </div>
      ) : (
        <section aria-labelledby="feed-title" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="feed-title" className="text-13 text-muted-foreground">
              <span className="sr-only">Alert feed: </span>
              {unreadCount > 0 ? (
                <>
                  <span className="font-mono tabular-nums text-foreground">{unreadCount}</span> unread of{' '}
                  <span className="font-mono tabular-nums">{alerts.length}</span>
                </>
              ) : (
                'Everything is read'
              )}
            </h2>
            <Segmented<Filter>
              label="Show alerts"
              value={filter}
              onChange={(v) => {
                setFilter(v);
                setFilterTouched(true);
              }}
              items={[
                { value: 'unread', label: 'Unread', count: unreadCount },
                { value: 'all', label: 'All', count: alerts.length },
              ]}
            />
          </div>

          {loadError && (
            <Alert tone="warning" action={<Button size="sm" variant="outline" onClick={() => void loadAlerts()}>Refresh</Button>}>
              This list may be out of date. {loadError}
            </Alert>
          )}

          {visible.length === 0 ? (
            alerts.length > 0 ? (
              <EmptyState
                title="You are all caught up"
                description="Every alert has been read. We check weekly and email you only when something changes."
                action={
                  <Button size="sm" variant="outline" onClick={() => setFilter('all')}>
                    Show all {alerts.length} alerts
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="Nothing new"
                description="We check weekly and email you only when something changes."
              />
            )
          ) : (
            <div className="space-y-4">
              {groups.map((g) => (
                <section key={g.key} aria-labelledby={`day-${g.key}`}>
                  <h3
                    id={`day-${g.key}`}
                    className="mb-1.5 text-2xs font-medium uppercase tracking-[0.06em] text-subtle-foreground"
                  >
                    {g.label}
                  </h3>
                  <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-1">
                    {g.items.map((a) => (
                      <AlertRow
                        key={a.id}
                        alert={a}
                        busy={pending.has(a.id) || markingAll}
                        onMarkRead={(x) => void markRead(x)}
                        onOpen={(x) => void markRead(x, true)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
