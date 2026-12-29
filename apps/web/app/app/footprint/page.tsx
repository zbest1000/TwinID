'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError, DATA_CHANGED_EVENT, footprintApi, type Finding, type FootprintGraph } from '../../../lib/api';
import { SEVERITY_ORDER, type SeverityLevel } from '../../../lib/severity';
import { cn } from '../../../lib/utils';
import { Alert } from '../../../components/ui/alert';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Drawer } from '../../../components/ui/drawer';
import { EmptyState } from '../../../components/ui/empty-state';
import { Kpi } from '../../../components/ui/kpi';
import { PageHeader } from '../../../components/ui/page-header';
import { Skeleton } from '../../../components/ui/skeleton';
import { TabPanel, Tabs } from '../../../components/ui/tabs';
import { CloseIcon } from '../../../components/ui/drawer';
import { FootprintMap } from './_components/footprint-map';
import { FootprintLegend, FootprintList } from './_components/footprint-list';
import { NodeDetail, findNode, nodeHeading } from './_components/node-detail';
import { buildModel, computeLayout, sourceTypeLabel } from './_components/model';

type View = 'map' | 'list';
const TABS_ID = 'fp-view';

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

const DESCRIPTION = 'You in the centre; your details and the people listings tie to you on the inner ring; and where each one shows up.';

export default function FootprintPage() {
  const { user } = useAuth();
  const [graph, setGraph] = useState<FootprintGraph | null>(null);
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [animate, setAnimate] = useState(false);
  const drewOnce = useRef(false);
  const isDesktop = useMediaQuery('(min-width: 1024px)');

  // Very small screens start on the list: the map would be illegible at 390px.
  useEffect(() => {
    if (window.matchMedia('(max-width: 639px)').matches) setView('list');
  }, []);

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    // The graph is required; findings only add per-finding links and statuses.
    const [g, f] = await Promise.allSettled([footprintApi.graph(), api.get<Finding[]>('/findings?limit=200&sort=risk')]);
    if (g.status === 'fulfilled') {
      setGraph(g.value);
      setFindings(f.status === 'fulfilled' && Array.isArray(f.value) ? f.value : null);
    } else {
      setGraph(null);
      setError(g.reason instanceof ApiError ? g.reason.message : 'We could not load your footprint. Check your connection and try again.');
    }
    setLoading(false);
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
  }, [load]);

  const model = useMemo(() => (graph ? buildModel(graph, findings) : null), [graph, findings]);
  const layout = useMemo(() => (model ? computeLayout(model, expanded) : null), [model, expanded]);

  // One-time draw-in the first time the map has data.
  useEffect(() => {
    if (!layout || drewOnce.current || view !== 'map') return;
    drewOnce.current = true;
    setAnimate(true);
    const t = window.setTimeout(() => setAnimate(false), 650);
    return () => window.clearTimeout(t);
  }, [layout, view]);

  const selected = model && layout ? findNode(model, layout, selectedId) : undefined;
  // A source folded into "+N more" highlights its group on the map.
  const mapSelectedId = selectedId && layout ? (layout.visibleOf.get(selectedId) ?? selectedId) : null;

  // Escape clears the selection from anywhere on the page (the mobile sheet handles its own).
  useEffect(() => {
    if (!selectedId || !isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setSelectedId(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectedId, isDesktop]);

  const header = <PageHeader title="Footprint" description={DESCRIPTION} />;

  if (!user.emailVerified) {
    return (
      <div className="space-y-6">
        {header}
        <Alert tone="warning" title="Verify your email first">
          Your footprint map appears after your email is verified and you run a scan.
        </Alert>
      </div>
    );
  }

  if (loading && !graph) {
    return (
      <div className="space-y-6">
        {header}
        <div role="status" aria-live="polite" aria-busy="true" className="space-y-6">
          <span className="sr-only">Loading your footprint…</span>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border bg-surface-1 p-4">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-12" />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-center rounded-lg border border-border bg-surface-1 p-6">
            <div className="relative aspect-square w-full max-w-[460px]">
              <Skeleton className="absolute inset-0 rounded-full bg-transparent ring-1 ring-border" />
              <Skeleton className="absolute inset-[27%] rounded-full bg-transparent ring-1 ring-border" />
              <Skeleton className="absolute inset-[44%] rounded-full" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !graph || !model || !layout) {
    return (
      <div className="space-y-6">
        {header}
        <Alert
          tone="error"
          title="Your footprint did not load"
          action={
            <Button variant="outline" size="sm" onClick={() => void load()} loading={loading}>
              Try again
            </Button>
          }
        >
          {error ?? 'Something went wrong.'}
        </Alert>
      </div>
    );
  }

  if (graph.stats.findings === 0 || model.inner.length + model.groups.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="Run a scan to see your map"
          description="Once a scan finishes, this shows each detail you gave us and every place it shows up, so you can see what to act on first."
          action={
            <Link href="/app/scan" className={buttonClasses('primary')}>
              Run a scan
            </Link>
          }
        />
      </div>
    );
  }

  const { stats } = graph;
  const levels: SeverityLevel[] = SEVERITY_ORDER;
  const openSources = model.groups.reduce((s, g) => s + g.sources.length, 0);
  const typeSummary = Object.entries(stats.byType)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${n} ${sourceTypeLabel(t).toLowerCase()}${n === 1 ? '' : 's'}`)
    .slice(0, 2)
    .join(', ');

  const select = (id: string | null) => setSelectedId(id);
  const expand = (group: string) => {
    setExpanded((prev) => new Set(prev).add(group));
    // The cluster node goes away; keep the panel on the detail it belonged to.
    setSelectedId(group === 'you' ? null : group);
  };

  const detail =
    selected && selected.kind !== 'you' ? (
      <NodeDetail model={model} layout={layout} node={selected} onSelect={select} onExpand={expand} expanded={expanded} />
    ) : null;
  const heading = selected ? nodeHeading(model, selected) : null;

  return (
    <div className="space-y-6">
      {header}

      <div className={cn('grid grid-cols-2 gap-3', (stats.people ?? 0) > 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
        <Kpi label="Your details" value={stats.signals} hint="Emails, names, phones, usernames" />
        {(stats.people ?? 0) > 0 && (
          <Kpi label="People tied to you" value={stats.people ?? 0} hint="Relatives and others named on listings with you" />
        )}
        <Kpi label="Places they show up" value={stats.sources} hint={typeSummary || undefined} />
        <Kpi label="Findings mapped" value={stats.findings} hint="Excludes ones you marked not you" href="/app/findings" />
        <Kpi
          label="Sensitive data exposed"
          value={stats.attributes}
          severity={stats.credentialLeaks > 0 ? 'high' : undefined}
          severityLabel={stats.credentialLeaks > 0 ? `${stats.credentialLeaks} password` : undefined}
          hint={stats.attributes === 0 ? 'No passwords, addresses or IDs seen' : 'Passwords, addresses, IDs…'}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          id={TABS_ID}
          label="Footprint view"
          value={view}
          onChange={setView}
          items={[
            { value: 'map', label: 'Map' },
            { value: 'list', label: 'List view', count: openSources },
          ]}
        />
        <FootprintLegend levels={levels} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <TabPanel id={TABS_ID} value="map" active={view} className="rounded-lg border border-border bg-surface-1 p-3 outline-none sm:p-4">
            <FootprintMap model={model} layout={layout} selectedId={mapSelectedId} onSelect={select} animate={animate} />
          </TabPanel>
          <TabPanel id={TABS_ID} value="list" active={view} className="outline-none">
            <FootprintList model={model} selectedId={selectedId} onSelect={select} />
          </TabPanel>
        </div>

        {isDesktop && (
          <aside
            aria-label="Details"
            className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg border border-border bg-surface-1"
          >
            {heading && detail ? (
              <div key={selectedId} className="animate-fade-in">
                <div className="flex items-start gap-3 border-b border-border px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-subtle-foreground">{heading.kind}</p>
                    <h2 className="truncate text-base font-semibold text-foreground" title={heading.title}>
                      {heading.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => select(null)}
                    aria-label="Clear selection"
                    className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-3 hover:text-foreground"
                  >
                    <CloseIcon />
                  </button>
                </div>
                <div className="px-4 py-4">{detail}</div>
              </div>
            ) : (
              <div className="space-y-4 px-4 py-4">
                <div>
                  <h2 className="text-sm font-medium text-foreground">Pick a node to see details</h2>
                  <p className="mt-1 text-13 text-muted-foreground">
                    Select a detail to see everywhere it shows up, or a place to see what it shows about you and what you
                    can do.
                  </p>
                </div>
                <div>
                  <h3 className="text-2xs font-medium uppercase tracking-[0.06em] text-subtle-foreground">By kind of place</h3>
                  <ul className="mt-2 space-y-1.5">
                    {Object.entries(stats.byType)
                      .sort((a, b) => b[1] - a[1])
                      .map(([t, n]) => (
                        <li key={t} className="flex items-center justify-between text-13">
                          <span className="text-foreground">{sourceTypeLabel(t)}</span>
                          <span className="font-mono tabular-nums text-muted-foreground">{n}</span>
                        </li>
                      ))}
                  </ul>
                </div>
                {stats.topRiskSource && (
                  <p className="text-13 text-muted-foreground">
                    Highest risk right now: <span className="text-foreground">{stats.topRiskSource}</span>
                  </p>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {!isDesktop && (
        <Drawer open={!!detail} onClose={() => select(null)} title={heading?.title ?? ''} description={heading?.kind}>
          {detail}
        </Drawer>
      )}
    </div>
  );
}
