'use client';

import * as React from 'react';
import {
  ApiError,
  directoryApi,
  type DirectoryDetail,
  type DirectoryFields,
  type DirectoryRow,
  type OptOutMethod,
} from '../../../../lib/api';
import { Alert, Button, Checkbox, Field, FieldGroup, Select, Textarea } from '../../../../components/ui';
import { METHOD_LABEL, TIER_LABEL } from './directory-shared';

type Text = 'sourceName' | 'baseUrl' | 'optOutUrl' | 'contactUrl' | 'privacyPolicyUrl' | 'jurisdiction' | 'removalNotes';
type Flag = 'requiresListingUrl' | 'requiresEmailVerification' | 'requiresPhoneVerification' | 'requiresAccount' | 'requiresId';

const FLAGS: Array<[Flag, string]> = [
  ['requiresListingUrl', 'Link to the listing'],
  ['requiresEmailVerification', 'Email confirmation'],
  ['requiresPhoneVerification', 'Phone confirmation'],
  ['requiresAccount', 'An account'],
  ['requiresId', 'A copy of an ID'],
];

const EMPTY: DirectoryFields = {
  sourceName: '',
  baseUrl: null,
  optOutUrl: null,
  optOutMethod: null,
  parentSourceId: null,
  contactEmails: [],
  contactUrl: null,
  privacyPolicyUrl: null,
  requiresEmailVerification: null,
  requiresPhoneVerification: null,
  requiresId: null,
  requiresAccount: null,
  requiresListingUrl: null,
  optOutOnListing: false,
  jurisdiction: null,
  removalNotes: null,
  removalSupported: true,
  priorityTier: 3,
  scanEnabled: false,
};

/** Add or edit a directory record. Sends only what changed; the server validates again. */
export function DirectoryForm({
  detail,
  onDone,
  onCancel,
}: {
  detail: DirectoryDetail | null;
  onDone: (d: DirectoryDetail) => void;
  onCancel: () => void;
}) {
  const id = React.useId();
  const form = React.useRef<HTMLFormElement>(null);
  // The drawer may be scrolled down when editing starts.
  React.useEffect(() => form.current?.scrollIntoView({ block: 'start' }), []);
  const start: DirectoryFields = detail?.record ?? EMPTY;
  const [v, setV] = React.useState<DirectoryFields>(start);
  const [emails, setEmails] = React.useState(start.contactEmails.join(', '));
  const [reason, setReason] = React.useState('');
  const [markVerified, setMarkVerified] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [parents, setParents] = React.useState<Array<Pick<DirectoryRow, 'id' | 'name'>>>(
    detail?.contact.handledBy && start.parentSourceId ? [detail.contact.handledBy] : [],
  );

  // Parents are other records; load names once for the select.
  React.useEffect(() => {
    let live = true;
    void (async () => {
      const all: Array<Pick<DirectoryRow, 'id' | 'name'>> = [];
      for (let offset = 0; ; offset += 200) {
        const page = await directoryApi.list({ limit: 200, offset });
        all.push(...page.items);
        if (page.items.length < 200) break;
      }
      if (live) setParents(all.filter((p) => p.id !== detail?.record.id).sort((a, b) => a.name.localeCompare(b.name)));
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [detail?.record.id]);

  const set = <K extends keyof DirectoryFields>(k: K, value: DirectoryFields[K]) => setV((cur) => ({ ...cur, [k]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: DirectoryFields = { ...v, contactEmails: emails.split(/[\s,;]+/).filter(Boolean) };
    const patch: Partial<DirectoryFields> = {};
    for (const k of Object.keys(EMPTY) as Array<keyof DirectoryFields>) {
      if (JSON.stringify(next[k] ?? null) !== JSON.stringify(start[k] ?? null)) (patch as Record<string, unknown>)[k] = next[k];
    }
    if (detail && Object.keys(patch).length === 0) {
      setError('Nothing changed yet.');
      return;
    }
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      onDone(
        detail
          ? await directoryApi.update(detail.record.id, { ...patch, reason, ...(markVerified ? { markVerified } : {}) })
          : await directoryApi.create({ ...patch, reason }),
      );
    } catch (err) {
      const errors: Record<string, string> = {};
      if (err instanceof ApiError && Array.isArray(err.details)) {
        for (const d of err.details as Array<{ field: string; message: string }>) errors[d.field.split('.')[0]!] ??= d.message;
      }
      setFieldErrors(errors);
      setError(err instanceof ApiError && Object.keys(errors).length === 0 ? err.message : Object.keys(errors).length ? 'Check the marked fields.' : 'The change was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const text = (k: Text, label: string, hint?: string, type: 'text' | 'url' = 'text', required = false) => (
    <Field
      id={`${id}-${k}`}
      label={label}
      type={type}
      hint={hint}
      required={required}
      error={fieldErrors[k]}
      value={(v[k] as string | null) ?? ''}
      onChange={(e) => set(k, (e.target.value || (k === 'sourceName' ? '' : null)) as never)}
    />
  );

  return (
    <form ref={form} onSubmit={submit} className="space-y-4" noValidate>
      {text('sourceName', 'Name', undefined, 'text', true)}
      {text('baseUrl', 'Website', undefined, 'url', !detail)}
      {text('optOutUrl', 'Opt-out link', 'The page where a person starts a removal request.', 'url')}
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldGroup label="Method" htmlFor={`${id}-method`} error={fieldErrors.optOutMethod}>
          <Select id={`${id}-method`} value={v.optOutMethod ?? ''} onChange={(e) => set('optOutMethod', (e.target.value || null) as OptOutMethod | null)}>
            <option value="">Not recorded</option>
            {(Object.keys(METHOD_LABEL) as OptOutMethod[]).map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
        </FieldGroup>
        <FieldGroup label="Handled by" htmlFor={`${id}-parent`} error={fieldErrors.parentSourceId}>
          <Select id={`${id}-parent`} value={v.parentSourceId ?? ''} onChange={(e) => set('parentSourceId', e.target.value || null)}>
            <option value="">No other site</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </FieldGroup>
      </div>
      <Field
        id={`${id}-emails`}
        label="Contact emails"
        hint="Up to 5, separated by commas, best first. Company addresses only, not a named person’s."
        error={fieldErrors.contactEmails}
        value={emails}
        onChange={(e) => setEmails(e.target.value)}
      />
      {text('contactUrl', 'Contact page', undefined, 'url')}
      {text('privacyPolicyUrl', 'Privacy policy', undefined, 'url')}

      <fieldset>
        <legend className="text-13 font-medium text-foreground">What they ask for</legend>
        <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {FLAGS.map(([k, label]) => (
            <label key={k} className="flex items-center justify-between gap-3 text-13 text-muted-foreground">
              {label}
              <Select
                className="w-32 shrink-0"
                value={v[k] === null ? '' : String(v[k])}
                onChange={(e) => set(k, e.target.value === '' ? null : e.target.value === 'true')}
              >
                <option value="">Not known</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </Select>
            </label>
          ))}
        </div>
      </fieldset>

      <FieldGroup
        label="Instructions"
        htmlFor={`${id}-notes`}
        hint="Leave empty to use the ones TwinID writes from the fields above. In our own words: never copy another guide, promise a removal, or suggest a false ID."
        error={fieldErrors.removalNotes}
      >
        <Textarea id={`${id}-notes`} rows={3} maxLength={600} value={v.removalNotes ?? ''} onChange={(e) => set('removalNotes', e.target.value || null)} />
      </FieldGroup>

      <div className="grid gap-4 sm:grid-cols-2">
        <FieldGroup label="Priority" htmlFor={`${id}-tier`}>
          <Select id={`${id}-tier`} value={v.priorityTier} onChange={(e) => set('priorityTier', Number(e.target.value))}>
            {[1, 2, 3].map((t) => (
              <option key={t} value={t}>
                {t} · {TIER_LABEL[t]}
              </option>
            ))}
          </Select>
        </FieldGroup>
        {text('jurisdiction', 'Jurisdiction', 'State registry that lists it, for example CA.')}
      </div>
      <div className="space-y-2.5">
        <Check label="Search this site in scans" hint="Adds one paid search call to every scan." checked={v.scanEnabled} onChange={(on) => set('scanEnabled', on)} />
        <Check label="The opt-out control is on the listing page" checked={v.optOutOnListing} onChange={(on) => set('optOutOnListing', on)} />
        <Check label="Removes records on request" checked={v.removalSupported} onChange={(on) => set('removalSupported', on)} />
      </div>

      <div className="space-y-4 border-t border-border pt-4">
        <Field
          id={`${id}-reason`}
          label="Reason"
          hint="Kept in the change history and the audit log."
          required
          maxLength={300}
          error={fieldErrors.reason}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {detail && (
          <Check
            label="I opened the opt-out page and these details are right"
            hint="Marks the record verified today, under your account."
            checked={markVerified}
            onChange={setMarkVerified}
          />
        )}
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" loading={busy}>
            {detail ? 'Save changes' : 'Add broker'}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
  );
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-13 text-foreground">
      <Checkbox className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-xs text-subtle-foreground">{hint}</span>}
      </span>
    </label>
  );
}
