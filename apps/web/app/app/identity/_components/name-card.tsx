'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, type IdentitySnapshot } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { Field } from '../../../../components/ui/field';
import { useToast } from '../../../../components/ui/toast';

type Form = { first: string; middle: string; last: string; preferred: string; dob: string };

function fromSnap(s: IdentitySnapshot): Form {
  const i = s.identity!;
  return {
    first: i.legalFirstName ?? '',
    middle: i.legalMiddleName ?? '',
    last: i.legalLastName ?? '',
    preferred: i.preferredName ?? '',
    dob: (i.dateOfBirth ?? '').slice(0, 10),
  };
}

const opt = (v: string) => (v.trim() ? v.trim() : undefined);

/**
 * Name and date of birth. PATCH /identities/:id replaces every field, so we always
 * send the whole form: an empty field is sent as absent, which clears it (this is how
 * a preferred name is removed) and nothing the user didn't touch is lost.
 */
export function NameCard({ snap, onChange }: { snap: IdentitySnapshot; onChange: (s: IdentitySnapshot) => void }) {
  const { toast } = useToast();
  const initial = useMemo(() => fromSnap(snap), [snap]);
  const [form, setForm] = useState<Form>(initial);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setForm(initial), [initial]);

  const dirty = (Object.keys(form) as Array<keyof Form>).some((k) => form[k].trim() !== initial[k]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setSavedAt(null);
    setError(null);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (form.dob && !/^\d{4}-\d{2}-\d{2}$/.test(form.dob)) {
      setError('Enter the full date of birth.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await api.patch<IdentitySnapshot>(`/identities/${snap.identity!.id}`, {
        legalFirstName: form.first.trim() || null,
        legalMiddleName: form.middle.trim() || null,
        legalLastName: form.last.trim() || null,
        preferredName: form.preferred.trim() || null,
        dateOfBirth: form.dob.trim() || null,
      });
      onChange(result);
      setSavedAt(Date.now());
      toast({ tone: 'success', title: 'Name and birth date saved' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Nothing was changed. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Name and date of birth</CardTitle>
        <CardDescription>
          Your legal name is the core of every search. A birth date tells you apart from people with the same name.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id="id-first" label="First name" autoComplete="given-name" value={form.first} onChange={set('first')} />
            <Field
              id="id-middle"
              label="Middle name (optional)"
              autoComplete="additional-name"
              value={form.middle}
              onChange={set('middle')}
            />
            <Field id="id-last" label="Last name" autoComplete="family-name" value={form.last} onChange={set('last')} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              id="id-preferred"
              label="Preferred name (optional)"
              hint="Leave empty to remove it."
              autoComplete="nickname"
              value={form.preferred}
              onChange={set('preferred')}
            />
            <Field
              id="id-dob"
              label="Date of birth (optional)"
              hint="Stored encrypted."
              type="date"
              max={today}
              min="1900-01-01"
              autoComplete="bday"
              value={form.dob}
              onChange={set('dob')}
              className="[&_input]:font-mono [&_input]:tabular-nums"
            />
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
              <span aria-hidden className="text-[9px] leading-4">◆</span>
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="outline" loading={saving} disabled={!dirty}>
              Save changes
            </Button>
            <span aria-live="polite" className="text-13 text-muted-foreground">
              {savedAt && !dirty ? (
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="text-resolved">✓</span> Saved
                </span>
              ) : dirty ? (
                'Unsaved changes'
              ) : null}
            </span>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
