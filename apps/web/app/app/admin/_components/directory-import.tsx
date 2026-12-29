'use client';

import * as React from 'react';
import { ApiError, directoryApi, type ImportPreview } from '../../../../lib/api';
import { Alert, Button, Drawer, LoadingRows, useToast } from '../../../../components/ui';
import { ExternalLink } from '../../../../components/broker-contact';
import { ChangeValue, METHOD_LABEL, fieldName, showValue } from './directory-shared';
import { errorMessage, formatDateTime } from './shared';

/** Re-import from the workbook: read it now, show the difference, apply only on request. */
export function ImportDrawer({ open, onClose, onApplied }: { open: boolean; onClose: () => void; onApplied: () => void }) {
  const { toast } = useToast();
  const [plan, setPlan] = React.useState<ImportPreview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [applying, setApplying] = React.useState(false);

  const preview = React.useCallback(async () => {
    setPlan(null);
    setError(null);
    try {
      setPlan(await directoryApi.previewImport());
    } catch (e) {
      setError(errorMessage(e, 'The workbook could not be read. Nothing was changed.'));
    }
  }, []);
  React.useEffect(() => {
    if (open) void preview();
  }, [open, preview]);

  async function apply() {
    if (!plan) return;
    setApplying(true);
    try {
      const { counts } = await directoryApi.applyImport(plan.hash);
      toast({
        tone: 'success',
        title: 'Import applied',
        description: `${counts.added} added, ${counts.updated} updated, ${counts.newSuggestions} suggestions to review.`,
      });
      onApplied();
      onClose();
    } catch (e) {
      setError(errorMessage(e, 'The import was not applied. Nothing was changed.'));
      if (e instanceof ApiError && e.code === 'conflict') setPlan(null);
    } finally {
      setApplying(false);
    }
  }

  const c = plan?.counts;
  const nothing = !!c && c.added === 0 && c.updated === 0 && c.newSuggestions === 0;
  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="lg"
      title="Re-import from workbook"
      description="Reads the reference page now and shows what would change. Nothing is saved until you apply it."
      footer={
        plan ? (
          <>
            <Button onClick={() => void apply()} loading={applying} disabled={nothing}>
              Apply import
            </Button>
            <Button variant="ghost" onClick={onClose} disabled={applying}>
              {nothing ? 'Close' : 'Cancel'}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {error && (
          <Alert tone="error" title="Nothing was imported" action={<Button size="sm" variant="outline" onClick={() => void preview()}>Preview again</Button>}>
            {error}
          </Alert>
        )}
        {!plan && !error && (
          <>
            <p className="text-13 text-muted-foreground">Reading the workbook…</p>
            <LoadingRows variant="list" rows={6} />
          </>
        )}
        {plan && c && (
          <>
            <p className="text-13 text-muted-foreground">
              Reference:{' '}
              {plan.sourceUrl ? <ExternalLink href={plan.sourceUrl}>IntelTechniques Data Removal Workbook</ExternalLink> : 'IntelTechniques Data Removal Workbook'}
              . {plan.sourceLabel ? `The page says it was updated ${plan.sourceLabel}. ` : ''}Read {formatDateTime(plan.retrievedAt)}. Facts only: its notes are not
              copied.
            </p>
            <dl className="grid grid-cols-3 gap-3 rounded-lg border border-border p-3.5 sm:grid-cols-6">
              {(
                [
                  ['Entries', c.entries],
                  ['New', c.added],
                  ['Updated', c.updated],
                  ['To review', c.newSuggestions],
                  ['Unchanged', c.unchanged],
                  ['Not listed now', c.removedFromSource],
                ] as const
              ).map(([label, n]) => (
                <div key={label}>
                  <dt className="text-xs text-subtle-foreground">{label}</dt>
                  <dd className="font-mono text-base tabular-nums text-foreground">{n ?? 0}</dd>
                </div>
              ))}
            </dl>
            {nothing && (
              <Alert tone="success" title="The directory already matches the workbook">
                {c.pendingSuggestions ? `${c.pendingSuggestions} earlier suggestions are still waiting for a decision.` : 'There is nothing to apply.'}
              </Alert>
            )}
            {plan.conflicts.length > 0 && (
              <Group title="Differs from ours" note="Our values stay. These become suggestions for a person to decide.">
                {plan.conflicts.map((i) => (
                  <Item key={i.id} name={i.name}>
                    {i.suggestions.map((s) => (
                      <p key={s.field}>
                        <span className="text-subtle-foreground">{fieldName(s.field)}: </span>
                        <span className="[overflow-wrap:anywhere]">
                          ours {showValue(s.field, s.from)} · <span className="text-foreground">theirs {showValue(s.field, s.to)}</span>
                        </span>
                      </p>
                    ))}
                  </Item>
                ))}
              </Group>
            )}
            {plan.updated.length > 0 && (
              <Group title="Updated" note="Gaps we can fill, and values this workbook gave us before.">
                {plan.updated.map((i) => (
                  <Item key={i.id} name={i.name}>
                    {i.changes.map((s) => (
                      <p key={s.field}>
                        <span className="text-subtle-foreground">{fieldName(s.field)}: </span>
                        <ChangeValue field={s.field} from={s.from} to={s.to} />
                      </p>
                    ))}
                  </Item>
                ))}
              </Group>
            )}
            {plan.added.length > 0 && (
              <Group title="New records" note="Added as not yet verified, and not searched by scans.">
                {plan.added.map((i) => (
                  <Item key={i.name} name={i.name}>
                    <p>
                      {i.method ? METHOD_LABEL[i.method as keyof typeof METHOD_LABEL] : 'Method not recorded'}
                      {i.optOutUrl && <span className="[overflow-wrap:anywhere]"> · {i.optOutUrl}</span>}
                    </p>
                  </Item>
                ))}
              </Group>
            )}
            {plan.removed.length > 0 && (
              <Group title="No longer in the workbook" note="Nothing is deleted. Check whether these brokers still exist.">
                {plan.removed.map((i) => (
                  <Item key={i.id} name={i.name} />
                ))}
              </Group>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}

function Group({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      <p className="text-xs text-subtle-foreground">{note}</p>
      <ul className="mt-2 divide-y divide-border rounded-lg border border-border">{children}</ul>
    </section>
  );
}

function Item({ name, children }: { name: string; children?: React.ReactNode }) {
  return (
    <li className="px-3 py-2">
      <p className="text-13 font-medium text-foreground">{name}</p>
      {children && <div className="text-13 text-muted-foreground">{children}</div>}
    </li>
  );
}
