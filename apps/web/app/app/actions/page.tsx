'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  api,
  ApiError,
  type ActionWithStatus,
  type MonitoringRule,
  type RemovalAuthorization,
} from '../../../lib/api';
import { PageHeader } from '../../../components/ui/page-header';
import { Alert } from '../../../components/ui/alert';
import { Button, buttonClasses } from '../../../components/ui/button';
import { EmptyState } from '../../../components/ui/empty-state';
import { Skeleton } from '../../../components/ui/skeleton';
import { Tabs, TabPanel } from '../../../components/ui/tabs';
import { StatusLegend } from './_components/status-legend';
import { ActionRow } from './_components/action-row';
import { AuthorizationPanel } from './_components/authorization-panel';
import { AssistPanel } from './_components/assist-panel';
import { ActionDrawer } from './_components/action-drawer';
import { bucketOf, type Bucket } from './_components/model';
import { useFeatures } from '../../../lib/features';

const TABS_ID = 'removals';

const EMPTY_TAB: Record<Bucket, { title: string; text: string }> = {
  needs_you: { title: 'Nothing needs you right now', text: 'Requests waiting for your approval or a manual step show up here.' },
  in_progress: { title: 'Nothing in progress', text: 'Sent requests and broker replies we are still checking show up here.' },
  done: { title: 'Nothing finished yet', text: 'Requests we have verified ourselves, and items you chose to keep or monitor, show up here.' },
};

function ListSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <span className="sr-only">Loading removals…</span>
      <Skeleton className="h-10 w-full rounded-lg" />
      <Skeleton className="h-9 w-72" />
      <div className="overflow-hidden rounded-lg border border-border bg-surface-1">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2 border-t border-border px-4 py-3.5 first:border-t-0">
            <div className="flex items-center justify-between gap-4">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <Skeleton className="h-3 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RemovalsPage() {
  const { user } = useAuth();
  const [actions, setActions] = useState<ActionWithStatus[] | null>(null);
  const [auth, setAuth] = useState<RemovalAuthorization | null>(null);
  const [monitoring, setMonitoring] = useState<MonitoringRule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [tab, setTab] = useState<Bucket | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [agentRefused, setAgentRefused] = useState(false);
  // Agent sending is offered only when this deployment really has it (GET /features);
  // otherwise it is "Coming soon" and the submit endpoint is never called.
  const { features } = useFeatures();
  const agentUnavailable = !features.agentSubmission || agentRefused;
  const authRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    if (!user.emailVerified) return;
    try {
      const [acts, authz, mon] = await Promise.all([
        api.get<ActionWithStatus[]>('/actions'),
        api.get<RemovalAuthorization>('/removal/authorization').catch(() => null),
        api.get<MonitoringRule>('/monitoring').catch(() => null),
      ]);
      setActions(acts);
      setAuth(authz);
      setMonitoring(mon);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'We could not load your removals.');
    }
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const g: Record<Bucket, ActionWithStatus[]> = { needs_you: [], in_progress: [], done: [] };
    for (const a of actions ?? []) g[bucketOf(a)].push(a);
    return g;
  }, [actions]);

  // Land on the first tab that has something in it; keep the user's choice after that.
  const activeTab: Bucket =
    tab ?? (groups.needs_you.length ? 'needs_you' : groups.in_progress.length ? 'in_progress' : groups.done.length ? 'done' : 'needs_you');

  const openAction = actions?.find((a) => a.id === openId) ?? null;

  const replaceAction = useCallback((updated: ActionWithStatus) => {
    setActions((list) => (list ? list.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)) : list));
  }, []);

  if (!user.emailVerified) {
    return (
      <div className="space-y-6">
        <PageHeader title="Removals and actions" />
        <Alert tone="warning" title="Verify your email first">
          Removal requests appear here after you verify your email and act on a finding.
        </Alert>
      </div>
    );
  }

  const header = (
    <PageHeader
      title="Removals and actions"
      description="We never mark something removed on a broker’s word. Each status says exactly what we know."
      actions={
        <Link href="/app/findings" className={buttonClasses('outline', 'sm')}>
          View findings
        </Link>
      }
    />
  );

  if (error && !actions) {
    return (
      <div className="space-y-6">
        {header}
        <Alert
          tone="error"
          title="Removals did not load"
          action={
            <Button
              size="sm"
              variant="outline"
              loading={retrying}
              onClick={async () => {
                setRetrying(true);
                await load();
                setRetrying(false);
              }}
            >
              Retry
            </Button>
          }
        >
          {error} Nothing has changed with your requests.
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}

      {!actions ? (
        <ListSkeleton />
      ) : actions.length === 0 ? (
        <EmptyState
          title="No removal requests yet"
          description="Open a finding you have confirmed is yours and choose Request removal. Each request and its evidence will be tracked here."
          action={
            <Link href="/app/findings" className={buttonClasses('primary', 'sm')}>
              Go to findings
            </Link>
          }
        />
      ) : (
        <>
          {error && (
            <Alert tone="error" action={<Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>}>
              Could not refresh: {error} Showing the last loaded list.
            </Alert>
          )}
          <StatusLegend />

          <div className="space-y-3">
            <Tabs
              id={TABS_ID}
              label="Removal requests by stage"
              value={activeTab}
              onChange={setTab}
              items={[
                { value: 'needs_you', label: 'Needs you', count: groups.needs_you.length },
                { value: 'in_progress', label: 'In progress', count: groups.in_progress.length },
                { value: 'done', label: 'Done', count: groups.done.length },
              ]}
            />
            {(['needs_you', 'in_progress', 'done'] as const).map((b) => (
              <TabPanel key={b} id={TABS_ID} value={b} active={activeTab} className="rounded-lg focus-visible:outline-offset-2">
                {groups[b].length === 0 ? (
                  <EmptyState title={EMPTY_TAB[b].title} description={EMPTY_TAB[b].text} />
                ) : (
                  <ul className="overflow-hidden rounded-lg border border-border bg-surface-1">
                    {groups[b].map((a) => (
                      <ActionRow
                        key={a.id}
                        action={a}
                        monitoring={monitoring}
                        agentAuthorized={(auth?.authorized ?? false) && !agentUnavailable}
                        onOpen={setOpenId}
                      />
                    ))}
                  </ul>
                )}
              </TabPanel>
            ))}
          </div>

          <AssistPanel
            approvedCount={
              actions.filter((a) => a.actionType === 'request_removal' && a.userApproved && a.displayStatus === 'not_submitted').length
            }
          />

          {auth && <AuthorizationPanel ref={authRef} auth={auth} onChange={load} comingSoon={!features.agentSubmission} />}
        </>
      )}

      <ActionDrawer
        action={openAction}
        open={openAction !== null}
        onClose={() => setOpenId(null)}
        auth={auth}
        monitoring={monitoring}
        agentUnavailable={agentUnavailable}
        onAgentUnavailable={() => setAgentRefused(true)}
        onUpdated={replaceAction}
        onReload={load}
        onSetUpAuthorization={() => {
          setOpenId(null);
          setTimeout(() => {
            const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            authRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
            authRef.current?.focus({ preventScroll: true });
          }, 50);
        }}
      />
    </div>
  );
}
