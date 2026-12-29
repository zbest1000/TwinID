'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  DATA_CHANGED_EVENT,
  findingsApi,
  type FindingListItem,
  type OwnershipStatus,
} from '../../../lib/api';
import { Alert, Button, EmptyState, Kbd, PageHeader, buttonClasses, useToast } from '../../../components/ui';
import { FindingRow, FindingRowSkeleton } from './_components/finding-row';
import { FilterBar, OwnershipTabs, type OwnershipCounts } from './_components/findings-toolbar';
import { FindingDrawer } from './_components/finding-drawer';
import {
  hasNarrowing,
  readFilters,
  toQuery,
  writeFilters,
  type Filters,
  type OwnershipTab,
} from './_components/format';

const PAGE = 50;
const MAX_LIMIT = 200;
const TABS: OwnershipTab[] = ['all', 'unreviewed', 'mine', 'not_mine'];

// useSearchParams needs a Suspense boundary for the static build.
export default function FindingsPage() {
  return (
    <Suspense fallback={<FindingsFallback />}>
      <FindingsContent />
    </Suspense>
  );
}

function FindingsFallback() {
  return (
    <div className="space-y-5">
      <PageHeader title="Findings" description="Every match shows the evidence behind it, so you decide what is really you." />
      <div className="overflow-hidden rounded-lg border border-border bg-surface-1">
        <FindingRowSkeleton />
      </div>
    </div>
  );
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

function FindingsContent() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const spKey = searchParams.toString();
  const filters = useMemo(() => readFilters(new URLSearchParams(spKey)), [spKey]);
  const openId = searchParams.get('finding');
  const listKey = JSON.stringify(toQuery(filters));
  const countKey = JSON.stringify({ ...toQuery(filters, 'all'), sort: undefined });

  const [items, setItems] = useState<FindingListItem[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [counts, setCounts] = useState<OwnershipCounts>({});
  const [version, setVersion] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState(filters.q);
  const [retryTick, setRetryTick] = useState(0);

  const itemsRef = useRef<FindingListItem[] | null>(null);
  itemsRef.current = items;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const listReq = useRef(0);
  const countReq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const focusAfterClose = useRef<{ id: string; index: number } | null>(null);
  const pendingQ = useRef<string | null>(null);

  // ── URL helpers ────────────────────────────────────────────────────────────
  const replaceParams = useCallback(
    (mutate: (p: URLSearchParams) => URLSearchParams | void) => {
      const current = new URLSearchParams(window.location.search);
      const next = mutate(current) ?? current;
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [router, pathname],
  );

  const setFilters = useCallback(
    (patch: Partial<Filters>) => replaceParams((p) => writeFilters(p, { ...filtersRef.current, ...patch })),
    [replaceParams],
  );

  const openFinding = useCallback(
    (id: string) => {
      setActiveId(id);
      replaceParams((p) => {
        p.set('finding', id);
      });
    },
    [replaceParams],
  );

  const closeDrawer = useCallback(() => {
    if (openId) {
      const list = itemsRef.current ?? [];
      focusAfterClose.current = { id: openId, index: Math.max(0, list.findIndex((f) => f.id === openId)) };
    }
    replaceParams((p) => {
      p.delete('finding');
    });
  }, [openId, replaceParams]);

  // ── Search: debounced into ?q=, and follows outside changes (command palette) ──
  useEffect(() => {
    if (pendingQ.current !== null) {
      if (pendingQ.current === filters.q) pendingQ.current = null;
      return;
    }
    setSearch(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (search.trim() === filtersRef.current.q.trim()) return;
    const t = setTimeout(() => {
      pendingQ.current = search.trim();
      setFilters({ q: search });
    }, 300);
    return () => clearTimeout(t);
  }, [search, setFilters]);

  // ── Data ───────────────────────────────────────────────────────────────────
  const loadCounts = useCallback(async () => {
    const id = ++countReq.current;
    const base = toQuery(filtersRef.current, 'all');
    const results = await Promise.all(
      TABS.map((t) =>
        findingsApi.count({ ...base, ownership: t === 'all' ? undefined : t, sort: undefined }).catch(() => null),
      ),
    );
    if (id !== countReq.current) return;
    setCounts(Object.fromEntries(TABS.map((t, i) => [t, results[i]])) as OwnershipCounts);
  }, []);

  // New filter → fresh first page with a skeleton (never the previous filter's rows).
  useEffect(() => {
    if (!user.emailVerified) return;
    const id = ++listReq.current;
    setItems(null);
    setError(null);
    setMoreError(null);
    findingsApi
      .list({ ...toQuery(filtersRef.current), limit: PAGE, offset: 0 })
      .then((page) => {
        if (id !== listReq.current) return;
        setItems(page.items);
        setTotal(page.total);
      })
      .catch((e) => {
        if (id !== listReq.current) return;
        setError(e instanceof ApiError ? e.message : 'Could not load your findings.');
      });
  }, [listKey, user.emailVerified, retryTick]);

  useEffect(() => {
    if (!user.emailVerified) return;
    void loadCounts();
  }, [countKey, user.emailVerified, loadCounts]);

  /** Re-fetch everything currently shown, in place (no skeleton, no jump to top). */
  const refreshInPlace = useCallback(async () => {
    const id = ++listReq.current;
    const shown = itemsRef.current?.length ?? 0;
    const limit = Math.min(MAX_LIMIT, Math.max(PAGE, shown));
    void loadCounts();
    try {
      const page = await findingsApi.list({ ...toQuery(filtersRef.current), limit, offset: 0 });
      if (id !== listReq.current) return;
      setItems(page.items);
      setTotal(page.total);
    } catch {
      /* keep what is shown; the action itself already reported */
    }
  }, [loadCounts]);

  useEffect(() => {
    const on = () => void refreshInPlace();
    window.addEventListener(DATA_CHANGED_EVENT, on);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, on);
  }, [refreshInPlace]);

  async function loadMore() {
    const current = itemsRef.current ?? [];
    const id = listReq.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await findingsApi.list({ ...toQuery(filtersRef.current), limit: PAGE, offset: current.length });
      if (id !== listReq.current) return;
      const seen = new Set(current.map((f) => f.id));
      setItems([...current, ...page.items.filter((f) => !seen.has(f.id))]);
      setTotal(page.total);
    } catch (e) {
      setMoreError(e instanceof ApiError ? e.message : 'Could not load more.');
    } finally {
      setLoadingMore(false);
    }
  }

  // ── Ownership (keeps the user's place, updates counts, Undo for "Not me") ──
  const setOwnership = useCallback(
    async (id: string, next: Exclude<OwnershipStatus, 'unreviewed'>, prev: OwnershipStatus, quiet = false) => {
      const before = itemsRef.current ?? [];
      const index = before.findIndex((f) => f.id === id);
      const limit = Math.min(MAX_LIMIT, Math.max(PAGE, before.length));
      const req = ++listReq.current;
      try {
        const page = await findingsApi.setOwnership(id, next, { ...toQuery(filtersRef.current), limit, offset: 0 });
        if (req === listReq.current) {
          setItems(page.items);
          setTotal(page.total);
          // If the row left this view, keep the cursor at the same position.
          if (index >= 0 && !page.items.some((f) => f.id === id)) {
            const neighbour = page.items[Math.min(index, page.items.length - 1)];
            setActiveId(neighbour?.id ?? null);
          }
        }
        void loadCounts();
        setVersion((v) => v + 1);
        if (quiet) return;
        if (next === 'not_mine') {
          const back: Exclude<OwnershipStatus, 'unreviewed'> = prev === 'unreviewed' || prev === 'not_mine' ? 'unsure' : prev;
          toast({
            title: 'Marked as not you',
            description: 'It no longer counts toward your score.',
            tone: 'success',
            duration: 8000,
            action: {
              label: 'Undo',
              onClick: () => {
                void setOwnership(id, back, 'not_mine', true).then(() =>
                  toast({
                    title: back === 'unsure' ? 'Moved back to Not sure' : 'Undone',
                    description: back === 'unsure' ? 'You can decide later.' : undefined,
                    tone: 'info',
                  }),
                );
              },
            },
          });
        } else {
          toast({ title: next === 'mine' ? 'Marked as you' : 'Marked as not sure', tone: 'success' });
        }
      } catch (e) {
        toast({
          title: 'That did not go through',
          description: e instanceof ApiError ? e.message : 'Nothing was changed. Try again.',
          tone: 'error',
        });
      }
    },
    [loadCounts, toast],
  );

  // ── Keyboard: J/K or arrows move, Enter opens (native), Escape closes (Drawer) ──
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (document.querySelector('[role="alertdialog"]')) return;
      const list = itemsRef.current ?? [];
      if (e.key === '/' && !openId) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const key = e.key.toLowerCase();
      const isArrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
      if (key !== 'j' && key !== 'k' && !isArrow) return;
      if (!list.length) return;
      const dir = key === 'j' || e.key === 'ArrowDown' ? 1 : -1;
      if (openId) {
        // In the drawer, J/K step through findings; arrows keep scrolling the panel.
        if (isArrow) return;
        const i = list.findIndex((f) => f.id === openId);
        const target = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i) + dir))];
        if (target && target.id !== openId) {
          e.preventDefault();
          openFinding(target.id);
        }
        return;
      }
      // Arrows only when focus is in the list (other widgets use arrows themselves).
      if (isArrow && !listRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      const i = list.findIndex((f) => f.id === activeId);
      const target = list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + dir))];
      if (!target) return;
      setActiveId(target.id);
      listRef.current?.querySelector<HTMLElement>(`[data-finding-id="${target.id}"]`)?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openId, activeId, openFinding]);

  // Focus returns to the row (or its neighbour) after the drawer closes.
  useEffect(() => {
    if (openId || !focusAfterClose.current) return;
    const { id, index } = focusAfterClose.current;
    focusAfterClose.current = null;
    const t = setTimeout(() => {
      const root = listRef.current;
      if (!root) return;
      const row =
        root.querySelector<HTMLElement>(`[data-finding-id="${id}"]`) ??
        root.querySelectorAll<HTMLElement>('[data-finding-id]')[index] ??
        root.querySelector<HTMLElement>('[data-finding-id]:last-of-type');
      if (row) {
        setActiveId(row.dataset.findingId ?? null);
        row.focus({ preventScroll: false });
        row.scrollIntoView({ block: 'nearest' });
      }
    }, 0);
    return () => clearTimeout(t);
  }, [openId]);

  // Keep the drawer's row in view while stepping with J/K.
  useEffect(() => {
    if (!openId) return;
    listRef.current?.querySelector<HTMLElement>(`[data-finding-id="${openId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Findings" />
        <Alert tone="warning" title="Verify your email first">
          Findings appear here after your email is verified and you run a scan.
        </Alert>
      </div>
    );
  }

  const list = items ?? [];
  const tabStop = activeId && list.some((f) => f.id === activeId) ? activeId : list[0]?.id ?? null;
  const openIndex = openId ? list.findIndex((f) => f.id === openId) : -1;
  const narrowed = hasNarrowing(filters);
  const clearFilters = () => {
    setSearch('');
    pendingQ.current = '';
    setFilters({ q: '', sourceType: '', riskBand: '', band: '' });
  };
  const shownText =
    items && total !== null ? `Showing ${list.length} of ${total} ${total === 1 ? 'finding' : 'findings'}` : '';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Findings"
        description="Every match shows the evidence behind it, so you decide what is really you."
        actions={<OwnershipTabs value={filters.ownership} counts={counts} onChange={(o) => setFilters({ ownership: o })} />}
      />

      <div className="overflow-hidden rounded-lg border border-border bg-surface-1">
        <div className="border-b border-border px-3.5 py-3">
          <FilterBar
            filters={filters}
            search={search}
            onSearch={setSearch}
            onChange={setFilters}
            onClear={narrowed || filters.sort !== 'risk' ? clearFilters : null}
            searchRef={searchRef}
          />
        </div>

        <p className="sr-only" aria-live="polite">
          {items === null && !error ? 'Loading findings' : shownText}
        </p>

        {error ? (
          <div className="p-4">
            <Alert
              tone="error"
              title="Could not load your findings"
              action={
                <Button size="sm" variant="outline" onClick={() => setRetryTick((t) => t + 1)}>
                  Try again
                </Button>
              }
            >
              {error}
            </Alert>
          </div>
        ) : items === null ? (
          <FindingRowSkeleton />
        ) : list.length === 0 ? (
          <Empty
            filters={filters}
            narrowed={narrowed}
            allCount={counts.all ?? null}
            onClear={clearFilters}
            onTab={(o) => setFilters({ ownership: o })}
          />
        ) : (
          <>
            <ul ref={listRef} aria-label="Findings" className="divide-y divide-border">
              {list.map((f) => (
                <FindingRow
                  key={f.id}
                  item={f}
                  active={f.id === tabStop}
                  open={f.id === openId}
                  onOpen={openFinding}
                  onFocusRow={setActiveId}
                />
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-3.5 py-3">
              <p className="font-mono text-xs text-muted-foreground tabular-nums">{shownText}</p>
              <div className="flex items-center gap-3">
                <p className="hidden items-center gap-1.5 text-xs text-subtle-foreground lg:flex">
                  <Kbd>J</Kbd>
                  <Kbd>K</Kbd>
                  <span>move</span>
                  <Kbd className="ml-1.5">↵</Kbd>
                  <span>open</span>
                  <Kbd className="ml-1.5">/</Kbd>
                  <span>search</span>
                </p>
                {total !== null && list.length < total && (
                  <Button variant="outline" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                    Load {Math.min(PAGE, total - list.length)} more
                  </Button>
                )}
              </div>
              {moreError && (
                <p role="alert" className="basis-full text-13 text-critical">
                  {moreError}
                </p>
              )}
            </div>
          </>
        )}
      </div>

      <FindingDrawer
        findingId={openId}
        preview={openIndex >= 0 ? list[openIndex] : undefined}
        version={version}
        onClose={closeDrawer}
        onSetOwnership={(id, next, prev) => setOwnership(id, next, prev)}
        onChanged={() => void refreshInPlace()}
        position={openIndex >= 0 && total !== null ? { index: openIndex, count: total } : null}
      />
    </div>
  );
}

function Empty({
  filters,
  narrowed,
  allCount,
  onClear,
  onTab,
}: {
  filters: Filters;
  narrowed: boolean;
  allCount: number | null;
  onClear: () => void;
  onTab: (o: OwnershipTab) => void;
}) {
  if (narrowed) {
    return (
      <EmptyState
        bare
        title={filters.q.trim() ? `Nothing matches “${filters.q.trim()}”` : 'No findings match these filters'}
        description="Try a shorter search or fewer filters. Nothing is hidden from you; it just isn't in this view."
        action={
          <Button variant="outline" size="sm" onClick={onClear}>
            Clear filters
          </Button>
        }
      />
    );
  }
  switch (filters.ownership) {
    case 'unreviewed':
      return (
        <EmptyState
          bare
          title="You have made a call on everything"
          description="New matches from your next scan will show up here for you to check."
          action={
            <Button variant="outline" size="sm" onClick={() => onTab('mine')}>
              See what is yours
            </Button>
          }
        />
      );
    case 'mine':
      return (
        <EmptyState
          bare
          title="Nothing confirmed as yours yet"
          description="Open a match and choose “This is me” to unlock removal requests and monitoring."
          action={
            <Button variant="outline" size="sm" onClick={() => onTab('unreviewed')}>
              Review matches
            </Button>
          }
        />
      );
    case 'not_mine':
      return (
        <EmptyState
          bare
          title="Nothing marked as not you"
          description="When a match is someone else, choose “Not me”. It leaves your score, and repeated ones teach us to hide similar matches."
          action={
            <Button variant="outline" size="sm" onClick={() => onTab('unreviewed')}>
              Review matches
            </Button>
          }
        />
      );
    default:
      return (
        <EmptyState
          bare
          title={allCount === 0 ? 'No findings yet' : 'Nothing to show'}
          description="Run a scan and we will list every place you show up, with the evidence for each match."
          action={
            <Link href="/app" className={buttonClasses('primary', 'sm')}>
              Run a scan
            </Link>
          }
        />
      );
  }
}
