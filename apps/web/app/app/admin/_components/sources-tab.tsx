'use client';

import * as React from 'react';
import { adminApi, type AdminSource, type SourceHealth } from '../../../../lib/api';
import { Card } from '../../../../components/ui/card';
import { Input } from '../../../../components/ui/input';
import { Select } from '../../../../components/ui/select';
import { Switch } from '../../../../components/ui/switch';
import { SeverityBadge, SeverityGlyph } from '../../../../components/ui/severity-badge';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { EmptyState } from '../../../../components/ui/empty-state';
import { LoadingRows } from '../../../../components/ui/skeleton';
import { Button } from '../../../../components/ui/button';
import { Table, THead, TBody, TR, TH, TD } from '../../../../components/ui/table';
import { useToast } from '../../../../components/ui/toast';
import { SEVERITY, type SeverityLevel } from '../../../../lib/severity';
import { safeHref } from '../../../../lib/utils';
import { SectionError, UpdatedLine, errorMessage, formatRelative, hostOf, humanize, useNow, type Resource } from './shared';

const HEALTH: Record<SourceHealth, { level: SeverityLevel; label: string }> = {
  healthy: { level: 'resolved', label: 'Healthy' },
  degraded: { level: 'medium', label: 'Degraded' },
  down: { level: 'critical', label: 'Down' },
};
const HEALTH_VALUES: SourceHealth[] = ['healthy', 'degraded', 'down'];

function healthOf(s: AdminSource): SourceHealth {
  return (HEALTH_VALUES as string[]).includes(s.healthStatus) ? (s.healthStatus as SourceHealth) : 'healthy';
}

/** Health shown as glyph + word; the word is a borderless select so changing it stays inline. */
function HealthSelect({
  source,
  health,
  disabled,
  onChange,
}: {
  source: AdminSource;
  health: SourceHealth;
  disabled: boolean;
  onChange: (h: SourceHealth) => void;
}) {
  const meta = HEALTH[health];
  return (
    <div className={`flex items-center gap-1 ${SEVERITY[meta.level].text}`}>
      <SeverityGlyph level={meta.level} />
      <Select
        aria-label={`Health for ${source.sourceName}`}
        value={health}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as SourceHealth)}
        className="h-8 border-transparent bg-transparent pl-1 pr-7 text-xs font-medium text-current hover:border-control"
      >
        {HEALTH_VALUES.map((v) => (
          <option key={v} value={v}>
            {HEALTH[v].label}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function HealthBadge({ health }: { health: SourceHealth }) {
  const h = HEALTH[health];
  return <SeverityBadge level={h.level}>{h.label}</SeverityBadge>;
}

interface PendingChange {
  source: AdminSource;
  from: SourceHealth;
  to: SourceHealth;
}

export function SourcesTab({ sources }: { sources: Resource<AdminSource[]> }) {
  const now = useNow();
  const { toast } = useToast();
  const [q, setQ] = React.useState('');
  const [type, setType] = React.useState('all');
  const [health, setHealth] = React.useState<'all' | SourceHealth>('all');
  const [pending, setPending] = React.useState<PendingChange | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const list = sources.data ?? [];
  const types = React.useMemo(() => Array.from(new Set(list.map((s) => s.sourceType))).sort(), [list]);
  const counts = React.useMemo(() => {
    const c = { healthy: 0, degraded: 0, down: 0 };
    for (const s of list) c[healthOf(s)]++;
    return c;
  }, [list]);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter(
      (s) =>
        (type === 'all' || s.sourceType === type) &&
        (health === 'all' || healthOf(s) === health) &&
        (!needle ||
          s.sourceName.toLowerCase().includes(needle) ||
          (s.baseUrl ?? '').toLowerCase().includes(needle) ||
          (s.optOutUrl ?? '').toLowerCase().includes(needle)),
    );
  }, [list, q, type, health]);

  async function apply(source: AdminSource, to: SourceHealth) {
    const updated = await adminApi.updateSource(source.id, { healthStatus: to });
    sources.setData((cur) => (cur ?? []).map((s) => (s.id === source.id ? { ...s, ...(updated ?? {}), healthStatus: to } : s)));
  }

  async function undo(source: AdminSource, back: SourceHealth) {
    setBusyId(source.id);
    try {
      await apply(source, back);
      toast({ tone: 'success', title: `${source.sourceName} set back to ${HEALTH[back].label.toLowerCase()}` });
    } catch (e) {
      toast({ tone: 'error', title: 'Could not undo the change', description: errorMessage(e, 'Nothing was changed. Try again.') });
    } finally {
      setBusyId(null);
    }
  }

  const request = (source: AdminSource, to: SourceHealth) => {
    const from = healthOf(source);
    if (from !== to) setPending({ source, from, to });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-13 text-muted-foreground">
          {sources.data ? (
            <>
              <span className="font-mono text-foreground">{list.length}</span> sources ·{' '}
              <span className="font-mono text-foreground">{counts.healthy}</span> healthy ·{' '}
              <span className="font-mono text-foreground">{counts.degraded}</span> degraded ·{' '}
              <span className="font-mono text-foreground">{counts.down}</span> down (skipped by scans)
            </>
          ) : (
            'Source health and scan inclusion.'
          )}
        </p>
        <UpdatedLine loadedAt={sources.loadedAt} refreshing={sources.refreshing} onRefresh={() => void sources.reload({ silent: !!sources.data })} now={now} />
      </div>

      {sources.error && !sources.data ? (
        <SectionError what="the source registry" message={sources.error} onRetry={() => void sources.reload()} />
      ) : (
        <Card>
          <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center">
            <Input
              type="search"
              aria-label="Search sources"
              placeholder="Search by name or URL"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="sm:max-w-xs"
            />
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Select aria-label="Source type" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="all">All types</option>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {humanize(t)}
                  </option>
                ))}
              </Select>
              <Select aria-label="Health" value={health} onChange={(e) => setHealth(e.target.value as 'all' | SourceHealth)}>
                <option value="all">Any health</option>
                {HEALTH_VALUES.map((h) => (
                  <option key={h} value={h}>
                    {HEALTH[h].label}
                  </option>
                ))}
              </Select>
            </div>
            {sources.data && (
              <p className="text-xs text-subtle-foreground sm:ml-auto" aria-live="polite">
                Showing <span className="font-mono">{filtered.length}</span> of <span className="font-mono">{list.length}</span>
              </p>
            )}
          </div>

          {sources.loading || !sources.data ? (
            <div className="p-4">
              <LoadingRows variant="table" rows={8} />
            </div>
          ) : list.length === 0 ? (
            <EmptyState bare title="No sources registered" description="Sources are added by the registry seed and the state-registry import. Run the seed, then refresh." />
          ) : filtered.length === 0 ? (
            <EmptyState
              bare
              title="No sources match"
              description="Try a different search or clear the filters."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQ('');
                    setType('all');
                    setHealth('all');
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <>
              {/* Phones: stacked rows */}
              <ul className="divide-y divide-border md:hidden">
                {filtered.map((s) => (
                  <li key={s.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{s.sourceName}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {humanize(s.sourceType)} · {s.successRate}% success · recheck {s.recheckIntervalDays}d
                        </p>
                      </div>
                      <Switch
                        checked={healthOf(s) !== 'down'}
                        disabled={busyId === s.id}
                        onCheckedChange={(on) => request(s, on ? 'healthy' : 'down')}
                        aria-label={`Include ${s.sourceName} in scans`}
                        className="-my-2 -mr-2"
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <HealthBadge health={healthOf(s)} />
                      <Select
                        aria-label={`Set health for ${s.sourceName}`}
                        value={healthOf(s)}
                        disabled={busyId === s.id}
                        onChange={(e) => request(s, e.target.value as SourceHealth)}
                        className="h-9 text-13"
                      >
                        {HEALTH_VALUES.map((h) => (
                          <option key={h} value={h}>
                            Set {HEALTH[h].label.toLowerCase()}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </li>
                ))}
              </ul>

              {/* Desktop: dense table */}
              <div className="hidden md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Source</TH>
                      <TH>Type</TH>
                      <TH>Removal</TH>
                      <TH numeric>Recheck</TH>
                      <TH numeric>Success</TH>
                      <TH>Last check</TH>
                      <TH>Health</TH>
                      <TH>In scans</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {filtered.map((s) => {
                      const h = healthOf(s);
                      const host = hostOf(s.baseUrl ?? s.optOutUrl);
                      return (
                        <TR key={s.id} className="hover:bg-surface-2/50">
                          <TD className="max-w-[16rem] py-1.5">
                            <p className="truncate font-medium text-foreground">{s.sourceName}</p>
                            {host && (
                              <a
                                href={safeHref(s.baseUrl ?? s.optOutUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block truncate text-xs text-muted-foreground hover:text-primary hover:underline"
                              >
                                {host}
                              </a>
                            )}
                          </TD>
                          <TD className="whitespace-nowrap text-13 text-muted-foreground">{humanize(s.sourceType)}</TD>
                          <TD className="whitespace-nowrap text-13 text-muted-foreground">
                            {s.removalSupported ? humanize(s.optOutMethod ?? 'supported') : 'No'}
                          </TD>
                          <TD numeric className="text-muted-foreground">
                            {s.recheckIntervalDays}d
                          </TD>
                          <TD numeric className="text-muted-foreground">
                            {s.successRate}%
                          </TD>
                          <TD className="whitespace-nowrap text-xs text-muted-foreground" title={s.lastHealthCheckAt ?? undefined}>
                            {s.lastHealthCheckAt ? formatRelative(s.lastHealthCheckAt, now) : 'Never'}
                          </TD>
                          <TD className="py-0">
                            <HealthSelect source={s} health={h} disabled={busyId === s.id} onChange={(v) => request(s, v)} />
                          </TD>
                          <TD className="py-0">
                            <div className="flex items-center gap-1">
                              <Switch
                                checked={h !== 'down'}
                                disabled={busyId === s.id}
                                onCheckedChange={(on) => request(s, on ? 'healthy' : 'down')}
                                aria-label={`Include ${s.sourceName} in scans`}
                              />
                              <span className="text-xs text-muted-foreground" aria-hidden>
                                {h === 'down' ? 'Off' : 'On'}
                              </span>
                            </div>
                          </TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </Table>
              </div>
            </>
          )}
        </Card>
      )}

      {pending && (
        <ConfirmDialog
          open
          onClose={() => setPending(null)}
          title={
            pending.to === 'down'
              ? `Take ${pending.source.sourceName} out of scans?`
              : pending.from === 'down'
                ? `Put ${pending.source.sourceName} back into scans?`
                : `Mark ${pending.source.sourceName} as ${HEALTH[pending.to].label.toLowerCase()}?`
          }
          item={
            <>
              {pending.source.sourceName} <span className="text-muted-foreground">({humanize(pending.source.sourceType)})</span> ·{' '}
              {HEALTH[pending.from].label} → <strong className="font-medium">{HEALTH[pending.to].label}</strong>
            </>
          }
          consequence={
            pending.to === 'down'
              ? 'Scans that start after this change skip this source, so no new findings come from it until it is turned back on.'
              : pending.to === 'degraded'
                ? 'The source stays in scans on a best-effort basis and is flagged as degraded.'
                : 'Scans that start after this change check this source as normal.'
          }
          reversibility={{
            reversible: true,
            text: 'Change it back here at any time. The automated health check may also update this status on its next run.',
          }}
          next="The change is saved immediately and recorded in the audit log as a source update under your account."
          confirmLabel={pending.to === 'down' ? 'Take out of scans' : `Set ${HEALTH[pending.to].label.toLowerCase()}`}
          onConfirm={async () => {
            const { source, from, to } = pending;
            setBusyId(source.id);
            try {
              await apply(source, to);
            } catch (e) {
              throw new Error(errorMessage(e, 'The change did not go through. Nothing was changed.'));
            } finally {
              setBusyId(null);
            }
            toast({
              tone: 'success',
              title: `${source.sourceName} marked ${HEALTH[to].label.toLowerCase()}`,
              description: to === 'down' ? 'New scans will skip it.' : from === 'down' ? 'New scans will include it.' : undefined,
              action: { label: 'Undo', onClick: () => void undo(source, from) },
            });
          }}
        />
      )}
    </div>
  );
}
