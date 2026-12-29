'use client';

import * as React from 'react';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  labelingApi,
  type LabelBenchmarkSet,
  type LabelMetrics,
  type LabelQueueItem,
  type LabelValue,
} from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { Button } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { Input } from '../../../components/ui/input';
import { Kbd } from '../../../components/ui/kbd';
import { PageHeader } from '../../../components/ui/page-header';
import { ProgressBar } from '../../../components/ui/progress-bar';
import { Select } from '../../../components/ui/select';
import { LoadingRows } from '../../../components/ui/skeleton';
import { useToast } from '../../../components/ui/toast';
import { EvidenceCard, LABEL_META, LabelButtons } from './_components/evidence-card';
import { PrecisionPanel } from './_components/precision-panel';

const STAFF_ROLES = ['admin', 'support_agent'];
/** Labels are held this long before they are sent, because the API cannot change a saved label. */
const UNDO_WINDOW_MS = 5_000;

interface Pending {
  item: LabelQueueItem;
  label: LabelValue;
  failureMode: string;
  benchmark: '' | LabelBenchmarkSet;
  timer: ReturnType<typeof setTimeout>;
  deadline: number;
}

function msg(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

export default function LabelingPage() {
  const { user } = useAuth();
  if (!STAFF_ROLES.includes(user.role)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Labeling" />
        <Alert tone="warning" title="Internal tool">
          The labeling tool is available to TwinID staff only.
        </Alert>
      </div>
    );
  }
  return <LabelingTool />;
}

function LabelingTool() {
  const { toast } = useToast();
  const [items, setItems] = React.useState<LabelQueueItem[]>([]);
  const [queueLoading, setQueueLoading] = React.useState(true);
  const [queueError, setQueueError] = React.useState<string | null>(null);
  const [metrics, setMetrics] = React.useState<LabelMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = React.useState(true);
  const [metricsError, setMetricsError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [saved, setSaved] = React.useState(0);
  const [skipped, setSkipped] = React.useState(0);
  const [failureMode, setFailureMode] = React.useState('');
  const [benchmark, setBenchmark] = React.useState<'' | LabelBenchmarkSet>('');
  const [now, setNow] = React.useState(() => Date.now());

  const pendingRef = React.useRef<Pending | null>(null);
  pendingRef.current = pending;
  /** Ids already labeled (or being sent) this session, so a refetch never shows them again. */
  const doneIds = React.useRef(new Set<string>());

  const loadMetrics = React.useCallback(async (silent = false) => {
    if (!silent) setMetricsLoading(true);
    try {
      setMetrics(await labelingApi.metrics());
      setMetricsError(null);
    } catch (e) {
      setMetricsError(msg(e, 'Metrics could not be loaded.'));
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  const loadQueue = React.useCallback(async (mode: 'replace' | 'append' = 'replace') => {
    if (mode === 'replace') setQueueLoading(true);
    try {
      const q = (await labelingApi.queue()) ?? [];
      const fresh = q.filter((i) => !doneIds.current.has(i.findingId));
      setItems((cur) => {
        if (mode === 'replace') return fresh;
        const have = new Set(cur.map((i) => i.findingId));
        return [...cur, ...fresh.filter((i) => !have.has(i.findingId))];
      });
      setQueueError(null);
    } catch (e) {
      setQueueError(msg(e, 'The labeling queue could not be loaded.'));
    } finally {
      setQueueLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadQueue();
    void loadMetrics();
  }, [loadQueue, loadMetrics]);

  const commit = React.useCallback(
    async (p: Pending) => {
      clearTimeout(p.timer);
      setPending((cur) => (cur && cur.item.findingId === p.item.findingId ? null : cur));
      try {
        await labelingApi.label(p.item.findingId, {
          label: p.label,
          ...(p.failureMode.trim() ? { failureMode: p.failureMode.trim().slice(0, 500) } : {}),
          ...(p.benchmark ? { inBenchmarkSet: p.benchmark } : {}),
        });
        setSaved((n) => n + 1);
        void loadMetrics(true);
      } catch (e) {
        doneIds.current.delete(p.item.findingId);
        setItems((cur) => [p.item, ...cur.filter((i) => i.findingId !== p.item.findingId)]);
        toast({
          tone: 'error',
          title: `Label not saved for “${p.item.title ?? 'Untitled finding'}”`,
          description: `${msg(e, 'The request failed.')} It is back at the front of the queue.`,
        });
      }
    },
    [loadMetrics, toast],
  );

  // Send any held label when leaving the page.
  React.useEffect(() => {
    const flush = () => {
      if (pendingRef.current) void commit(pendingRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [commit]);

  // Tick for the undo countdown.
  React.useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [pending]);

  // Top up the batch when it runs low.
  React.useEffect(() => {
    if (!queueLoading && !queueError && items.length > 0 && items.length < 5) void loadQueue('append');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  const current = items[0] ?? null;

  const applyLabel = React.useCallback(
    (label: LabelValue) => {
      if (!current) return;
      if (pendingRef.current) void commit(pendingRef.current);
      doneIds.current.add(current.findingId);
      const p: Pending = {
        item: current,
        label,
        failureMode,
        benchmark,
        deadline: Date.now() + UNDO_WINDOW_MS,
        timer: setTimeout(() => void commit(p), UNDO_WINDOW_MS),
      };
      setPending(p);
      setNow(Date.now());
      setItems((cur) => cur.slice(1));
      setFailureMode('');
      setBenchmark('');
    },
    [current, failureMode, benchmark, commit],
  );

  const undo = React.useCallback(() => {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    doneIds.current.delete(p.item.findingId);
    setPending(null);
    setItems((cur) => [p.item, ...cur.filter((i) => i.findingId !== p.item.findingId)]);
    setFailureMode(p.failureMode);
    setBenchmark(p.benchmark);
  }, []);

  const skip = React.useCallback(() => {
    if (items.length < 2) return;
    setItems((cur) => [...cur.slice(1), cur[0]!]);
    setSkipped((n) => n + 1);
  }, [items.length]);

  // Keyboard: 1/2/3 label, U undo, S skip. Ignored while typing or with a dialog open.
  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      const k = e.key.toLowerCase();
      const label = (Object.keys(LABEL_META) as LabelValue[]).find((l) => LABEL_META[l].key === k);
      if (label && current) {
        e.preventDefault();
        applyLabel(label);
      } else if (k === 'u' && pendingRef.current) {
        e.preventDefault();
        undo();
      } else if (k === 's' && current) {
        e.preventDefault();
        skip();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, applyLabel, undo, skip]);

  const done = saved + (pending ? 1 : 0);
  const remaining = items.length;
  const secondsLeft = pending ? Math.max(0, Math.ceil((pending.deadline - now) / 1000)) : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Labeling"
        description="Judge whether each matching-engine result is really the profile owner. Labels feed the precision evaluation."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-3">
          {/* Session progress */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-13 text-muted-foreground" aria-live="polite">
              <span className="font-mono text-foreground">{done}</span> labeled this session ·{' '}
              <span className="font-mono text-foreground">{remaining}</span> left in this batch
              {skipped > 0 && (
                <>
                  {' '}
                  · <span className="font-mono text-foreground">{skipped}</span> skipped
                </>
              )}
            </p>
            {done + remaining > 0 && (
              <ProgressBar
                value={done}
                max={done + remaining}
                size="sm"
                label="Batch progress"
                valueText={`${done} of ${done + remaining} labeled`}
                className="max-w-48 flex-1"
              />
            )}
          </div>

          {queueError && !current ? (
            <Alert
              tone="error"
              title="Could not load the queue"
              action={
                <Button size="sm" variant="outline" onClick={() => void loadQueue()}>
                  Try again
                </Button>
              }
            >
              {queueError}
            </Alert>
          ) : queueLoading ? (
            <Card className="p-4">
              <LoadingRows variant="list" rows={4} />
            </Card>
          ) : !current ? (
            <EmptyState
              title={done > 0 ? 'Batch complete' : 'Nothing left to label'}
              description={
                done > 0
                  ? 'Every finding in this batch has a label. New matcher output appears here as scans complete.'
                  : 'There are no unlabeled findings right now. New matcher output appears here as scans complete.'
              }
              action={
                <Button variant="outline" onClick={() => void loadQueue()}>
                  Check for new findings
                </Button>
              }
            />
          ) : (
            <>
              <EvidenceCard item={current} position={done + 1} total={done + remaining} />
              <LabelButtons onLabel={applyLabel} />
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <div className="space-y-1">
                  <label htmlFor="label-failure-mode" className="block text-xs font-medium text-muted-foreground">
                    Why it went wrong <span className="font-normal text-subtle-foreground">(optional)</span>
                  </label>
                  <Input
                    id="label-failure-mode"
                    value={failureMode}
                    maxLength={500}
                    onChange={(e) => setFailureMode(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLInputElement).blur()}
                    placeholder="e.g. name collision with a public figure"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="label-benchmark" className="block text-xs font-medium text-muted-foreground">
                    Add to eval set <span className="font-normal text-subtle-foreground">(optional)</span>
                  </label>
                  <Select
                    id="label-benchmark"
                    className="w-full"
                    value={benchmark}
                    onChange={(e) => setBenchmark(e.target.value as '' | LabelBenchmarkSet)}
                  >
                    <option value="">None</option>
                    <option value="benchmark">Benchmark</option>
                    <option value="disambiguation">Disambiguation</option>
                  </Select>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle-foreground">
                <span className="max-sm:hidden">
                  <Kbd>1</Kbd> <Kbd>2</Kbd> <Kbd>3</Kbd> label
                </span>
                <span className="max-sm:hidden">
                  <Kbd>U</Kbd> undo
                </span>
                <span className="max-sm:hidden">
                  <Kbd>S</Kbd> skip
                </span>
                <Button size="sm" variant="ghost" onClick={skip} disabled={items.length < 2} className="ml-auto">
                  Skip for now
                </Button>
              </div>
            </>
          )}

          {/* Undo bar: the label is only sent when the window closes. */}
          <div aria-live="polite" className="min-h-[52px]">
            {pending && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-surface-1 px-3.5 py-2.5 text-13">
                <span aria-hidden className={LABEL_META[pending.label].glyphClass}>
                  {LABEL_META[pending.label].glyph}
                </span>
                <p className="min-w-0 flex-1 text-foreground">
                  <span className="font-medium">{LABEL_META[pending.label].title}</span>
                  <span className="text-muted-foreground">
                    {' '}
                    · {pending.item.title ?? 'Untitled finding'} · saving in <span className="font-mono">{secondsLeft}s</span>
                  </span>
                </p>
                <Button size="sm" variant="outline" onClick={undo}>
                  Undo <Kbd className="ml-1">U</Kbd>
                </Button>
              </div>
            )}
            {!pending && saved > 0 && (
              <p className="px-1 py-2 text-xs text-subtle-foreground">Saved labels are final: the labeling API does not support changing them.</p>
            )}
          </div>
        </div>

        <div className="lg:sticky lg:top-4">
          <PrecisionPanel metrics={metrics} loading={metricsLoading} error={metricsError} onRetry={() => void loadMetrics()} />
        </div>
      </div>
    </div>
  );
}
