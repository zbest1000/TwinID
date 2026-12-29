'use client';

import * as React from 'react';
import { directoryApi, type DirectoryFilter, type DirectoryRow, type DirectorySummary, type OptOutMethod } from '../../../../lib/api';
import {
  Button,
  Card,
  Drawer,
  EmptyState,
  Input,
  Kpi,
  LoadingRows,
  Segmented,
  Select,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
  buttonClasses,
  useToast,
} from '../../../../components/ui';
import { ExternalLink, FRESHNESS } from '../../../../components/broker-contact';
import { DirectoryDrawer } from './directory-drawer';
import { DirectoryForm } from './directory-form';
import { ImportDrawer } from './directory-import';
import { GlyphLabel, METHOD_LABEL, OUTCOME, TIER_LABEL } from './directory-shared';
import { SectionError, UpdatedLine, errorMessage, formatDateTime, formatRelative, hostOf, useNow, type Resource } from './shared';

const PAGE = 50;
const EMPTY: DirectoryFilter = { status: '', method: '', tier: '', hasEmail: '', family: '' };

/** Broker directory: who to contact, kept current by people and an automatic monitor. */
export function DirectoryTab({ summary }: { summary: Resource<DirectorySummary> }) {
  const now = useNow();
  const { toast } = useToast();
  const [filter, setFilter] = React.useState<DirectoryFilter>(EMPTY);
  const [search, setSearch] = React.useState('');
  const [q, setQ] = React.useState('');
  const [offset, setOffset] = React.useState(0);
  const [rows, setRows] = React.useState<DirectoryRow[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [loadedAt, setLoadedAt] = React.useState<number | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const req = React.useRef(0);

  React.useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = React.useCallback(async () => {
    const id = ++req.current;
    setRefreshing(true);
    try {
      const page = await directoryApi.list({ ...filter, q, limit: PAGE, offset });
      if (id !== req.current) return;
      setRows(page.items);
      setTotal(page.total ?? page.items.length);
      setError(null);
      setLoadedAt(Date.now());
    } catch (e) {
      if (id === req.current) setError(errorMessage(e, 'The directory could not be loaded.'));
    } finally {
      if (id === req.current) setRefreshing(false);
    }
  }, [filter, q, offset]);
  React.useEffect(() => void load(), [load]);

  const refresh = () => {
    void load();
    void summary.reload({ silent: true });
  };
  const set = (patch: Partial<DirectoryFilter>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setOffset(0);
  };
  const filtered = q !== '' || Object.values(filter).some(Boolean);
  const s = summary.data;
  const lastImport = s?.lastImports.workbook;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Brokers" value={s?.total ?? '—'} hint={s ? `${s.scanned} searched by scans` : undefined} />
        <Kpi
          label="Verified"
          value={s ? s.verifiedPct : '—'}
          suffix={s ? '%' : undefined}
          hint={s ? `${s.verified} in the last ${s.staleDays} days` : undefined}
          bar={s?.verifiedPct}
        />
        <Kpi
          label="Needs attention"
          value={s?.needsAttention ?? '—'}
          hint={s ? `${s.changed} changed · ${s.broken} broken · ${s.stale} stale` : undefined}
        />
        <Kpi
          label="Last check"
          value={s ? (s.lastCheckedAt ? formatRelative(s.lastCheckedAt, now) : 'Never') : '—'}
          hint={s ? `Each opt-out page about every ${s.checkIntervalDays} days` : undefined}
          className="[&_.font-mono]:text-title"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setImporting(true)}>
          Re-import from workbook
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          Add broker
        </Button>
        <a href={directoryApi.exportUrl('csv')} download className={buttonClasses('outline', 'sm')}>
          Export CSV
        </a>
        <a href={directoryApi.exportUrl('json')} download className={buttonClasses('outline', 'sm')}>
          Export JSON
        </a>
        <div className="sm:ml-auto">
          <UpdatedLine loadedAt={loadedAt} refreshing={refreshing} onRefresh={refresh} now={now} />
        </div>
      </div>

      <Segmented
        label="Status"
        value={filter.status || 'all'}
        onChange={(v) => set({ status: v === 'all' ? '' : v })}
        items={[
          { value: 'all', label: 'All', count: s?.total },
          { value: 'attention', label: 'Needs attention', count: s?.needsAttention },
          { value: 'verified', label: 'Verified', count: s?.verified },
          { value: 'stale', label: 'Stale', count: s?.stale },
          { value: 'unverified', label: 'Not verified', count: s?.unverified },
          { value: 'changed', label: 'Changed', count: s?.changed },
          { value: 'broken', label: 'Broken', count: s?.broken },
        ]}
      />

      {error && !rows ? (
        <SectionError what="the broker directory" message={error} onRetry={() => void load()} />
      ) : (
        <Card>
          <div className="grid grid-cols-2 gap-2 border-b border-border p-3 sm:flex sm:flex-wrap sm:items-center">
            <Input
              type="search"
              aria-label="Search brokers"
              placeholder="Name, website or email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="col-span-2 sm:w-56"
            />
            <Filter label="Method" value={filter.method ?? ''} onChange={(v) => set({ method: v as OptOutMethod })}>
              <option value="">Any method</option>
              {(Object.keys(METHOD_LABEL) as OptOutMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
              <option value="not_recorded">Not recorded</option>
            </Filter>
            <Filter label="Priority" value={filter.tier ?? ''} onChange={(v) => set({ tier: v })}>
              <option value="">Any priority</option>
              {[1, 2, 3].map((t) => (
                <option key={t} value={t}>
                  {t} · {TIER_LABEL[t]}
                </option>
              ))}
            </Filter>
            <Filter label="Contact email" value={filter.hasEmail ?? ''} onChange={(v) => set({ hasEmail: v })}>
              <option value="">Email or not</option>
              <option value="true">Has an email</option>
              <option value="false">No email</option>
            </Filter>
            <Filter label="Family" value={filter.family ?? ''} onChange={(v) => set({ family: v })}>
              <option value="">Family or not</option>
              <option value="true">In a family</option>
              <option value="false">On its own</option>
            </Filter>
          </div>

          {!rows ? (
            <div className="p-4">
              <LoadingRows variant="table" rows={8} />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              bare
              title={filtered ? 'No broker matches' : 'The directory is empty'}
              description={filtered ? 'Try a different search or clear the filters.' : 'Run the broker seed, or import from the workbook.'}
              action={
                filtered ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFilter(EMPTY);
                      setSearch('');
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <ul className="divide-y divide-border md:hidden">
                {rows.map((b) => (
                  <li key={b.id}>
                    <button type="button" onClick={() => setOpenId(b.id)} className="row-hover block w-full px-4 py-3 text-left">
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground">{b.name}</span>
                        <GlyphLabel level={FRESHNESS[b.freshness].level}>{FRESHNESS[b.freshness].label}</GlyphLabel>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {b.optOutMethod ? METHOD_LABEL[b.optOutMethod] : 'Method not recorded'}
                        {family(b) && ` · ${family(b)}`}
                        {b.pendingSuggestions > 0 && ` · ${b.pendingSuggestions} to review`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Broker</TH>
                      <TH>Status</TH>
                      <TH>Method</TH>
                      <TH>Contact</TH>
                      <TH>Family</TH>
                      <TH>Priority</TH>
                      <TH>Last check</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {rows.map((b) => (
                      <TR key={b.id} className="hover:bg-surface-2/50">
                        <TD className="max-w-[14rem] py-1.5">
                          <button
                            type="button"
                            onClick={() => setOpenId(b.id)}
                            className="hit-44 block max-w-full truncate text-left font-medium text-foreground hover:text-primary hover:underline"
                          >
                            {b.name}
                          </button>
                          <span className="block truncate text-xs text-muted-foreground">
                            {hostOf(b.website) || 'No website'}
                            {b.scanEnabled && ' · in scans'}
                          </span>
                        </TD>
                        <TD className="py-1.5" title={b.statusReason ?? undefined}>
                          <GlyphLabel level={FRESHNESS[b.freshness].level}>{FRESHNESS[b.freshness].label}</GlyphLabel>
                          {b.pendingSuggestions > 0 && <span className="block text-xs text-muted-foreground">{b.pendingSuggestions} to review</span>}
                        </TD>
                        <TD className="whitespace-nowrap text-13 text-muted-foreground">
                          {b.optOutMethod ? METHOD_LABEL[b.optOutMethod] : 'Not recorded'}
                        </TD>
                        <TD className="max-w-[13rem] truncate text-13 text-muted-foreground" title={b.contactEmails.join(', ') || undefined}>
                          {b.contactEmails[0] ?? '—'}
                        </TD>
                        <TD className="max-w-[10rem] truncate text-13 text-muted-foreground">{family(b) ?? '—'}</TD>
                        <TD className="whitespace-nowrap text-13 text-muted-foreground">
                          <span className="font-mono">{b.priorityTier}</span> · {TIER_LABEL[b.priorityTier]}
                        </TD>
                        <TD className="whitespace-nowrap py-1.5 text-13 text-muted-foreground" title={b.lastCheckedAt ?? undefined}>
                          {b.lastCheckOutcome && b.lastCheckedAt ? (
                            <>
                              {OUTCOME[b.lastCheckOutcome].label}
                              <span className="block text-xs text-subtle-foreground">{formatRelative(b.lastCheckedAt, now)}</span>
                            </>
                          ) : (
                            'Never'
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                <p className="text-xs text-subtle-foreground" aria-live="polite">
                  <span className="font-mono tabular-nums">
                    {offset + 1}–{offset + rows.length}
                  </span>{' '}
                  of <span className="font-mono tabular-nums">{total}</span>
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                    Previous
                  </Button>
                  <Button size="sm" variant="outline" disabled={offset + rows.length >= total} onClick={() => setOffset(offset + PAGE)}>
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      )}

      <p className="text-xs text-subtle-foreground">
        Reference: <ExternalLink href="https://inteltechniques.com/workbook">IntelTechniques Data Removal Workbook</ExternalLink>. TwinID uses its facts only and
        writes its own instructions.
        {lastImport && ` Last import that changed something: ${formatDateTime(lastImport.at)}.`}
      </p>

      <DirectoryDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />
      <ImportDrawer open={importing} onClose={() => setImporting(false)} onApplied={refresh} />
      <Drawer open={adding} onClose={() => setAdding(false)} size="lg" title="Add a broker" description="Starts as not yet verified.">
        <DirectoryForm
          detail={null}
          onCancel={() => setAdding(false)}
          onDone={(d) => {
            setAdding(false);
            refresh();
            setOpenId(d.record.id);
            toast({ tone: 'success', title: `${d.record.sourceName} added` });
          }}
        />
      </Drawer>
    </div>
  );
}

function family(b: DirectoryRow): string | null {
  if (b.handledBy) return `via ${b.handledBy.name}`;
  return b.covers > 0 ? `covers ${b.covers}` : null;
}

function Filter({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="sm:w-auto">
      {children}
    </Select>
  );
}
