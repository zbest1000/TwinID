'use client';

import { useState } from 'react';
import { ApiError } from '../../../../lib/api';
import { cn } from '../../../../lib/utils';
import { Badge } from '../../../../components/ui/badge';
import { Button } from '../../../../components/ui/button';
import { Checkbox } from '../../../../components/ui/checkbox';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { Field, FieldGroup } from '../../../../components/ui/field';
import { Select } from '../../../../components/ui/select';
import { useToast } from '../../../../components/ui/toast';
import type { SignalItem, SignalKindDef } from './signal-kinds';

export function LockGlyph({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className={cn('shrink-0', className)}>
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * One reusable editor for every list-shaped detail (other names, emails, phones,
 * places, work, schools, businesses, properties): why it helps, what is on file, remove with confirmation,
 * and an add form with visible labels. Nothing saves until the user presses Add.
 */
export function SignalEditor({
  kind,
  items,
  onAdd,
  onRemove,
}: {
  kind: SignalKindDef;
  items: SignalItem[];
  onAdd: (body: Record<string, unknown>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<SignalItem | null>(null);
  const formId = `add-${kind.key}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = kind.build(values);
    if (typeof body === 'string') {
      setError(body);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onAdd(body);
      const main = kind.fields.find((f) => f.wide)?.name;
      const shown = (main && values[main]?.trim()) || kind.noun;
      setValues({});
      toast({ tone: 'success', title: `Added ${shown}`, description: 'Used from your next scan.' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Could not add that ${kind.noun}. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  const set = (name: string, v: string) => {
    setValues((prev) => ({ ...prev, [name]: v }));
    if (error) setError(null);
  };

  const textFields = kind.fields.filter((f) => f.control !== 'checkbox' && f.control !== 'radio');
  const checkFields = kind.fields.filter((f) => f.control === 'checkbox');
  const radioFields = kind.fields.filter((f) => f.control === 'radio');
  // Short forms keep the button on the field row; longer ones put it after every control.
  const inlineSubmit = textFields.length <= 3 && radioFields.length === 0;
  const submitButton = (
    <Button type="submit" loading={busy} className="max-sm:w-full">
      Add {kind.noun}
    </Button>
  );

  return (
    <div className="space-y-4">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground">
        <span>{kind.why}</span>
        {kind.encrypted && (
          <span className="inline-flex items-center gap-1 text-subtle-foreground">
            <LockGlyph /> Stored encrypted.
          </span>
        )}
      </p>
      {kind.scope && (
        <p className="flex items-start gap-1.5 text-13 font-medium text-foreground">
          <span aria-hidden className="mt-px text-muted-foreground">ⓘ</span>
          {kind.scope}
        </p>
      )}

      {items.length > 0 ? (
        <ul className="divide-y divide-border rounded-md border border-border" aria-label={kind.label}>
          {items.map((item) => (
            <li key={item.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5 pl-3 pr-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="min-w-0 truncate text-sm text-foreground [overflow-wrap:anywhere]">{item.value}</span>
                {item.meta.map((m) => (
                  <Badge key={m} tone="neutral" glyph={false}>
                    {m}
                  </Badge>
                ))}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground max-sm:min-h-11"
                onClick={() => setConfirm(item)}
                aria-label={`Remove ${item.value}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-md border border-dashed border-border px-4 py-5 text-center">
          <p className="text-sm text-foreground">No {kind.label.toLowerCase()} yet</p>
          <p className="mt-0.5 text-13 text-muted-foreground">Add one below. It is used from your next scan.</p>
        </div>
      )}

      <form
        onSubmit={submit}
        className="space-y-3 rounded-md border border-border bg-surface-2/40 p-3"
        aria-label={`Add ${kind.noun === 'name' ? 'a name or username' : `${/^[aeiou]/.test(kind.noun) ? 'an' : 'a'} ${kind.noun}`}`}
        noValidate
      >
        <div className="flex flex-wrap items-end gap-3">
          {textFields.map((f) => {
            const id = `${formId}-${f.name}`;
            const width = f.wide ? 'min-w-[12rem] flex-[2_1_14rem]' : 'min-w-[7rem] flex-[1_1_8rem]';
            if (f.control === 'select') {
              return (
                <FieldGroup key={f.name} label={f.label} htmlFor={id} className={width}>
                  <Select
                    id={id}
                    className="w-full"
                    value={values[f.name] ?? f.options?.[0]?.value ?? ''}
                    onChange={(e) => set(f.name, e.target.value)}
                  >
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </FieldGroup>
              );
            }
            return (
              <Field
                key={f.name}
                id={id}
                className={width}
                label={f.optional ? `${f.label} (optional)` : f.label}
                type={f.type ?? 'text'}
                inputMode={f.inputMode}
                placeholder={f.placeholder}
                maxLength={f.maxLength}
                autoComplete={f.autoComplete}
                value={values[f.name] ?? ''}
                onChange={(e) => set(f.name, e.target.value)}
                aria-invalid={error ? true : undefined}
              />
            );
          })}
          {inlineSubmit && submitButton}
        </div>
        {radioFields.map((f) => {
          const id = `${formId}-${f.name}`;
          const current = values[f.name] ?? f.defaultValue ?? '';
          return (
            <fieldset key={f.name} className="min-w-0">
              <legend id={`${id}-legend`} className="text-13 font-medium text-foreground">
                {f.label}
              </legend>
              <div className="mt-1 flex flex-wrap gap-x-5">
                {f.options?.map((o) => (
                  <label
                    key={o.value || 'unset'}
                    className="flex min-h-9 cursor-pointer items-center gap-2 text-13 text-muted-foreground max-sm:min-h-11"
                  >
                    <input
                      type="radio"
                      name={id}
                      value={o.value}
                      checked={current === o.value}
                      onChange={() => set(f.name, o.value)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
        {checkFields.length > 0 && (
          <div className="flex flex-wrap gap-x-5">
            {checkFields.map((f) => (
              <label key={f.name} className="flex min-h-9 cursor-pointer items-center gap-2 text-13 text-muted-foreground max-sm:min-h-11">
                <Checkbox
                  checked={values[f.name] === 'true'}
                  onChange={(e) => set(f.name, e.target.checked ? 'true' : '')}
                />
                {f.label}
              </label>
            ))}
          </div>
        )}
        {!inlineSubmit && <div>{submitButton}</div>}
        {kind.note && (
          <p className="flex items-start gap-1.5 text-xs text-subtle-foreground">
            <span aria-hidden className="mt-px">ⓘ</span>
            {kind.note}
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
            <span aria-hidden className="text-[9px] leading-4">◆</span>
            {error}
          </p>
        )}
      </form>

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={`Remove this ${kind.noun}?`}
        item={<span className="font-medium">{confirm?.value}</span>}
        consequence="Future scans stop using it to find and match pages about you, so results can be less accurate. Findings you already have are not changed."
        reversibility={{ reversible: true, text: 'Add it again at any time.' }}
        next="It is removed from your profile now and left out of your next scan."
        confirmLabel={`Remove ${kind.noun}`}
        onConfirm={async () => {
          if (!confirm) return;
          const label = confirm.value;
          try {
            await onRemove(confirm.id);
          } catch (err) {
            throw new Error(err instanceof ApiError ? err.message : 'Could not remove it. Nothing was changed.');
          }
          toast({ tone: 'success', title: `Removed ${label}` });
        }}
      />
    </div>
  );
}
