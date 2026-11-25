'use client';

import * as React from 'react';
import { FunnelEvent } from '@twinid/shared/src/api';
import type { AdminMetrics } from '../../../../lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { Kpi } from '../../../../components/ui/kpi';
import { Segmented } from '../../../../components/ui/tabs';
import { Skeleton, LoadingRows } from '../../../../components/ui/skeleton';
import { EmptyState } from '../../../../components/ui/empty-state';
import { Table, THead, TBody, TR, TH, TD } from '../../../../components/ui/table';
import { cn } from '../../../../lib/utils';
import { SectionError, UpdatedLine, useNow, type Resource } from './shared';

/** Plain-language names for the canonical activation funnel (§2.2, @twinid/shared FunnelEvent). */
const STEP_LABEL: Record<string, string> = {
  [FunnelEvent.VISITED]: 'Visited the site',
  [FunnelEvent.STARTED_SCAN]: 'Started a scan',
  [FunnelEvent.COMPLETED_IDENTITY_ENTRY]: 'Entered 3+ identity details',
  [FunnelEvent.COMPLETED_INITIAL_SCAN]: 'Finished first scan',
  [FunnelEvent.REVIEWED_FIRST_FINDING]: 'Reviewed a finding',
  [FunnelEvent.CONFIRMED_FIRST_FINDING]: 'Confirmed a finding',
  [FunnelEvent.CREATED_FIRST_ACTION]: 'Created a removal request',
  [FunnelEvent.VERIFIED_FIRST_REMOVAL]: 'Verified a removal',
  [FunnelEvent.UPGRADED_TO_PAID]: 'Upgraded to paid',
};

/** Funnel order = declaration order of the shared FunnelEvent constant. */
const FUNNEL_ORDER: string[] = Object.values(FunnelEvent);

interface Step {
  event: string;
  label: string;
  count: number;
  /** count ÷ previous step, null for the first step or when the previous is 0. */
  stepRate: number | null;
  /** count ÷ first step. */
  ofFirst: number | null;
}

function buildSteps(funnel: AdminMetrics['funnel']): Step[] {
  const counts = new Map(funnel.map((f) => [f.eventName, f.count]));
  const first = counts.get(FUNNEL_ORDER[0]!) ?? 0;
  return FUNNEL_ORDER.map((event, i) => {
    const count = counts.get(event) ?? 0;
    const prev = i === 0 ? null : (counts.get(FUNNEL_ORDER[i - 1]!) ?? 0);
    return {
      event,
      label: STEP_LABEL[event] ?? event,
      count,
      stepRate: prev ? count / prev : null,
      ofFirst: i === 0 ? null : first ? count / first : null,
    };
  });
}

function pct(r: number | null): string {
  if (r === null) return '—';
  const v = r * 100;
  return `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1)}%`;
}

export function OverviewTab({ metrics }: { metrics: Resource<AdminMetrics> }) {
  const now = useNow();
  const m = metrics.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-13 text-muted-foreground">Anonymised counts across all accounts. No personal content.</p>
        <UpdatedLine loadedAt={metrics.loadedAt} refreshing={metrics.refreshing} onRefresh={() => void metrics.reload({ silent: !!m })} now={now} />
      </div>

      {metrics.error && !m ? (
        <SectionError what="metrics" message={metrics.error} onRetry={() => void metrics.reload()} />
      ) : metrics.loading || !m ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border bg-surface-1 p-4">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-7 w-20" />
              </div>
            ))}
          </div>
          <Card>
            <CardContent className="pt-4">
              <LoadingRows variant="table" rows={6} />
            </CardContent>
          </Card>
        </>
      ) : (
        <>
          {metrics.error && (
            <p role="alert" className="text-xs text-critical">
              Refresh failed: {metrics.error} Showing the last loaded numbers.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Users" value={m.users.toLocaleString()} hint="Registered accounts" />
            <Kpi label="Identities" value={m.identities.toLocaleString()} hint="Profiles being monitored" />
            <Kpi label="Findings" value={m.findings.toLocaleString()} hint="Across all identities" />
            <Kpi label="Jobs" value={m.jobs.toLocaleString()} hint="Scans and lookups, all time" />
          </div>
          <FunnelCard funnel={m.funnel} />
          <OtherEvents funnel={m.funnel} />
        </>
      )}
    </div>
  );
}

function FunnelCard({ funnel }: { funnel: AdminMetrics['funnel'] }) {
  const [view, setView] = React.useState<'chart' | 'table'>('chart');
  const steps = React.useMemo(() => buildSteps(funnel), [funnel]);
  const max = Math.max(1, ...steps.map((s) => s.count));
  const anyEvents = steps.some((s) => s.count > 0);
  const overHundred = steps.some((s) => s.stepRate !== null && s.stepRate > 1);
  const first = steps[0]!;
  const last = steps[steps.length - 1]!;

  return (
    <Card>
      <CardHeader
        action={
          anyEvents ? (
            <Segmented
              label="Funnel view"
              variant="segmented"
              value={view}
              onChange={setView}
              items={[
                { value: 'chart', label: 'Chart' },
                { value: 'table', label: 'Table' },
              ]}
            />
          ) : undefined
        }
      >
        <CardTitle>Activation funnel</CardTitle>
        <CardDescription>
          Event counts per step, in funnel order.
          {anyEvents && first.count > 0 && last.count <= first.count && (
            <>
              {' '}
              End to end: <span className="font-mono text-foreground">{pct(last.count / first.count)}</span> of first-step events.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!anyEvents ? (
          <EmptyState
            bare
            title="No funnel events yet"
            description="Counts appear here as people visit, scan and review findings. Nothing has been recorded so far."
          />
        ) : view === 'chart' ? (
          <>
            <ol className="space-y-1" aria-label="Activation funnel steps">
              {steps.map((s, i) => (
                <li
                  key={s.event}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1 sm:grid-cols-[13rem_minmax(0,1fr)_7.5rem]"
                >
                  <div className="col-start-1 row-start-1 min-w-0 sm:col-start-auto sm:row-start-auto">
                    <p className="truncate text-13 text-foreground">
                      <span className="mr-2 font-mono text-xs text-subtle-foreground">{i + 1}</span>
                      {s.label}
                    </p>
                  </div>
                  <div className="col-span-2 col-start-1 row-start-2 flex items-center gap-2 sm:col-span-1 sm:col-start-auto sm:row-start-auto">
                    <div className="h-5 flex-1 overflow-hidden rounded-[3px] bg-surface-2" aria-hidden>
                      <div
                        className={cn('h-full rounded-[3px] bg-subtle-foreground/70', s.count === 0 && 'bg-transparent')}
                        style={{ width: `${(s.count / max) * 100}%` }}
                      />
                    </div>
                    <span className="w-10 text-right font-mono text-13 tabular-nums text-foreground">{s.count.toLocaleString()}</span>
                  </div>
                  <p className="col-start-2 row-start-1 text-right font-mono text-xs tabular-nums text-muted-foreground sm:col-start-auto sm:row-start-auto">
                    {s.stepRate === null ? (
                      <span className="text-subtle-foreground">{i === 0 ? 'start' : '—'}</span>
                    ) : (
                      <>
                        <span className="sr-only">Step conversion </span>
                        <span aria-hidden>→ </span>
                        {pct(s.stepRate)}
                        {s.stepRate > 1 && <span aria-label="see note">†</span>}
                      </>
                    )}
                  </p>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-subtle-foreground">
              Bars are scaled to the largest step. → is conversion from the previous step.
              {overHundred && ' † Above 100% means the event fires more than once per person (repeat scans, several findings) or the previous step is under-reported. These are event counts, not unique people.'}
            </p>
          </>
        ) : (
          <Table>
            <caption className="sr-only">Activation funnel event counts with step conversion</caption>
            <THead>
              <TR>
                <TH>#</TH>
                <TH>Step</TH>
                <TH>Event</TH>
                <TH numeric>Count</TH>
                <TH numeric>From previous</TH>
                <TH numeric>Of first step</TH>
              </TR>
            </THead>
            <TBody>
              {steps.map((s, i) => (
                <TR key={s.event}>
                  <TD numeric className="text-subtle-foreground">
                    {i + 1}
                  </TD>
                  <TD className="whitespace-nowrap">{s.label}</TD>
                  <TD className="font-mono text-xs text-muted-foreground">{s.event}</TD>
                  <TD numeric>{s.count.toLocaleString()}</TD>
                  <TD numeric>{pct(s.stepRate)}</TD>
                  <TD numeric>{pct(s.ofFirst)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function OtherEvents({ funnel }: { funnel: AdminMetrics['funnel'] }) {
  const others = funnel.filter((f) => !FUNNEL_ORDER.includes(f.eventName)).sort((a, b) => b.count - a.count);
  if (others.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Other events</CardTitle>
        <CardDescription>Recorded events that are not funnel steps.</CardDescription>
      </CardHeader>
      <CardContent className="px-0 pb-1">
        <ul className="grid border-t border-border sm:grid-cols-2 lg:grid-cols-3">
          {others.map((f) => (
            <li key={f.eventName} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
              <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{f.eventName}</span>
              <span className="font-mono text-13 tabular-nums text-foreground">{f.count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
