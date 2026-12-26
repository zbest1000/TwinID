'use client';

import * as React from 'react';
import { directoryApi, type DirectoryDetail, type FactOrigin } from '../../../../lib/api';
import { Alert, Badge, Button, ConfirmDialog, Drawer, LoadingRows, useToast } from '../../../../components/ui';
import { BrokerContactBlock, ExternalLink, FRESHNESS } from '../../../../components/broker-contact';
import { DirectoryForm } from './directory-form';
import { ChangeValue, GlyphLabel, OUTCOME, TIER_LABEL, fieldName, showValue } from './directory-shared';
import { errorMessage, formatDateTime, formatRelative, humanize, useNow } from './shared';

const ORIGIN: Record<FactOrigin, string> = { curated: 'TwinID list', workbook: 'Workbook', ca_registry: 'CA registry', staff: 'Staff' };
const PROVENANCE_FIELDS = [
  'baseUrl', 'optOutUrl', 'optOutMethod', 'parentSourceId', 'contactEmails', 'contactUrl', 'privacyPolicyUrl', 'requiresListingUrl',
  'requiresEmailVerification', 'requiresPhoneVerification', 'requiresAccount', 'requiresId', 'jurisdiction',
] as const;

/** Everything known about one directory record, and every way to maintain it. */
export function DirectoryDrawer({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast();
  const now = useNow();
  const [d, setD] = React.useState<DirectoryDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmVerify, setConfirmVerify] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      setD(await directoryApi.get(id));
    } catch (e) {
      setError(errorMessage(e, 'The record could not be loaded.'));
    }
  }, [id]);
  React.useEffect(() => {
    setD(null);
    setEditing(false);
    void load();
  }, [load]);

  if (!id) return null;

  const changed = (next: DirectoryDetail) => {
    setD(next);
    onChanged();
  };

  async function check() {
    setBusy('check');
    try {
      const r = await directoryApi.check(id!);
      changed(r.broker);
      toast({ tone: r.outcome === 'ok' ? 'success' : 'info', title: OUTCOME[r.outcome].label, description: r.detail });
    } catch (e) {
      toast({ tone: 'error', title: 'The check did not run', description: errorMessage(e, 'Try again.') });
    } finally {
      setBusy(null);
    }
  }

  async function decide(suggestionId: string, decision: 'accept' | 'reject') {
    setBusy(suggestionId);
    try {
      changed(await directoryApi.decide(id!, suggestionId, decision));
      toast({ tone: 'success', title: decision === 'accept' ? 'Suggestion applied' : 'Kept our value' });
    } catch (e) {
      toast({ tone: 'error', title: 'The decision was not saved', description: errorMessage(e, 'Try again.') });
    } finally {
      setBusy(null);
    }
  }

  const r = d?.record;
  const open = d?.suggestions.length ?? 0;
  return (
    <Drawer
      open
      onClose={onClose}
      size="lg"
      title={r?.sourceName ?? 'Broker'}
      description={r ? `${humanize(r.sourceType)} · priority ${r.priorityTier}, ${TIER_LABEL[r.priorityTier]?.toLowerCase()} · ${r.scanEnabled ? 'in scans' : 'directory only'}` : undefined}
      footer={
        d && !editing ? (
          <>
            <Button onClick={() => setConfirmVerify(true)} disabled={open > 0} title={open > 0 ? 'Decide the open suggestions first' : undefined}>
              Mark verified
            </Button>
            <Button variant="outline" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button variant="outline" loading={busy === 'check'} disabled={!r?.optOutUrl} onClick={() => void check()}>
              Run check now
            </Button>
          </>
        ) : undefined
      }
    >
      {error ? (
        <Alert tone="error" title="The record did not load" action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}>
          {error}
        </Alert>
      ) : !d || !r ? (
        <LoadingRows variant="list" rows={6} />
      ) : editing ? (
        <DirectoryForm
          detail={d}
          onCancel={() => setEditing(false)}
          onDone={(next) => {
            changed(next);
            setEditing(false);
            toast({ tone: 'success', title: `${next.record.sourceName} updated` });
          }}
        />
      ) : (
        <div className="space-y-6">
          <section aria-label="Status" className="space-y-1.5 rounded-lg bg-surface-1 p-3.5">
            <GlyphLabel level={FRESHNESS[d.freshness].level}>
              <span className="font-medium">{FRESHNESS[d.freshness].label}</span>
            </GlyphLabel>
            {r.statusReason && <p className="text-13 text-muted-foreground [overflow-wrap:anywhere]">{r.statusReason}</p>}
            <p className="text-xs text-subtle-foreground">
              {r.lastVerifiedAt
                ? `Verified ${formatDateTime(r.lastVerifiedAt)} by ${r.verifiedBy === 'automated' ? 'a confirmed removal' : (r.verifiedByEmail ?? 'staff')}`
                : 'Never verified'}
              {' · '}
              {r.lastCheckedAt ? `checked ${formatRelative(r.lastCheckedAt, now)}` : 'never checked'}
            </p>
          </section>

          {open > 0 && (
            <Section title={`Suggested changes (${open})`}>
              <ul className="space-y-2">
                {d.suggestions.map((s) => (
                  <li key={s.id} className="rounded-lg border border-border p-3">
                    <p className="text-13 font-medium text-foreground">{fieldName(s.field)}</p>
                    <dl className="mt-1.5 grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-13">
                      <dt className="text-subtle-foreground">Ours</dt>
                      <dd className="text-muted-foreground [overflow-wrap:anywhere]">{showValue(s.field, s.current)}</dd>
                      <dt className="text-subtle-foreground">Theirs</dt>
                      <dd className="text-foreground [overflow-wrap:anywhere]">{showValue(s.field, s.suggested)}</dd>
                    </dl>
                    <p className="mt-1.5 text-xs text-subtle-foreground">
                      {s.originLabel}
                      {s.retrievedAt && `, read ${formatDateTime(s.retrievedAt)}`}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" variant="outline" loading={busy === s.id} disabled={busy !== null} onClick={() => void decide(s.id, 'accept')}>
                        Use theirs
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void decide(s.id, 'reject')}>
                        Keep ours
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="What users see">
            <BrokerContactBlock contact={d.contact} />
          </Section>

          <Section title="Outcomes for real requests">
            {d.stats.requests === 0 ? (
              <p className="text-13 text-muted-foreground">No requests sent to this broker yet.</p>
            ) : (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-13 sm:grid-cols-3">
                <Stat label="Requests sent" value={d.stats.requests} />
                <Stat label="Verified gone" value={`${d.stats.verifiedGone} (${d.stats.verifiedGonePct ?? 0}%)`} />
                <Stat label="Median days" value={d.stats.medianDaysToRemoval ?? '—'} />
                <Stat label="Broker replied" value={d.stats.brokerReplied} />
                <Stat label="Came back" value={d.stats.reappearedPct === null ? '—' : `${d.stats.reappeared} (${d.stats.reappearedPct}%)`} />
                <Stat label="Still there after 45 days" value={d.stats.stillPresentOverdue} />
              </dl>
            )}
          </Section>

          <Section title="Where each fact came from">
            <ul className="divide-y divide-border rounded-lg border border-border text-13">
              {PROVENANCE_FIELDS.filter((f) => r.provenance[f] || showValue(f, r[f]) !== 'none').map((f) => {
                const p = r.provenance[f];
                return (
                  <li key={f} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block text-xs text-subtle-foreground">{fieldName(f)}</span>
                      <span className="text-foreground [overflow-wrap:anywhere]">
                        {f === 'parentSourceId' ? (d.contact.handledBy?.name ?? 'none') : showValue(f, r[f])}
                      </span>
                    </span>
                    <span className="text-right">
                      <Badge glyph={false}>{p ? ORIGIN[p.origin] : 'Not recorded'}</Badge>
                      {p?.retrievedAt && <span className="mt-0.5 block font-mono text-2xs text-subtle-foreground">{p.retrievedAt.slice(0, 10)}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section title="Checks">
            {d.checks.length === 0 ? (
              <p className="text-13 text-muted-foreground">
                {r.optOutUrl ? 'Not checked yet.' : 'There is no opt-out link to check.'}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {d.checks.map((c) => (
                  <li key={c.id} className="px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-3">
                      <GlyphLabel level={OUTCOME[c.outcome].level}>{OUTCOME[c.outcome].label}</GlyphLabel>
                      <span className="font-mono text-2xs text-subtle-foreground">{formatDateTime(c.checkedAt)}</span>
                    </div>
                    {c.detail && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.detail}</p>}
                    {c.finalUrl && c.finalUrl !== c.url && (
                      <p className="text-xs">
                        <ExternalLink href={c.finalUrl} />
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {r.nextCheckAt && <p className="mt-2 text-xs text-subtle-foreground">Next automatic check about {formatDateTime(r.nextCheckAt)}.</p>}
          </Section>

          <Section title="Change history">
            {d.changes.length === 0 ? (
              <p className="text-13 text-muted-foreground">No changes recorded.</p>
            ) : (
              <ul className="space-y-3">
                {d.changes.map((c) => (
                  <li key={c.id} className="border-l border-border pl-3 text-13">
                    <p>
                      <span className="font-medium text-foreground">{fieldName(c.field)}</span>{' '}
                      {c.field === 'record' || c.field === 'suggestion' ? (
                        <span className="text-muted-foreground">{showValue(c.field, c.newValue)}</span>
                      ) : (
                        <ChangeValue field={c.field} from={c.oldValue} to={c.newValue} />
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.reason}</p>
                    <p className="text-xs text-subtle-foreground">
                      {c.actorEmail ?? humanize(c.actor)} · {formatDateTime(c.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      )}

      {r && (
        <ConfirmDialog
          open={confirmVerify}
          onClose={() => setConfirmVerify(false)}
          title={`Mark ${r.sourceName} verified?`}
          item={
            <>
              {r.sourceName}
              {r.optOutUrl && (
                <span className="block">
                  <ExternalLink href={r.optOutUrl} />
                </span>
              )}
            </>
          }
          consequence="Tells users that a person confirmed these details today. Only do this after opening the opt-out page and checking the method, the contact and what it asks for."
          reversibility={{ reversible: true, text: 'Editing the contact details, or a changed page, takes the mark away again.' }}
          next="Your account and today’s date are recorded, and the page as last seen becomes the one future checks compare with."
          confirmLabel="Mark verified"
          onConfirm={async () => {
            try {
              changed(await directoryApi.verify(r.id));
            } catch (e) {
              throw new Error(errorMessage(e, 'Nothing was changed. Try again.'));
            }
            toast({ tone: 'success', title: `${r.sourceName} marked verified` });
          }}
        />
      )}
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-2xs font-medium uppercase tracking-[0.06em] text-subtle-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="font-mono tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
