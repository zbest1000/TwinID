'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError, type IdentitySnapshot } from '../../../lib/api';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import { Textarea } from '../../../components/ui/textarea';
import { Field } from '../../../components/ui/field';
import { Badge } from '../../../components/ui/badge';
import { Alert } from '../../../components/ui/alert';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card';
import { LoadingRows } from '../../../components/ui/skeleton';
import { ResumeUpload } from '../../../components/resume-upload';

export default function IdentityPage() {
  const { user } = useAuth();
  const [snap, setSnap] = useState<IdentitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    api
      .get<IdentitySnapshot[]>('/identities')
      .then((list) => setSnap(list[0] ?? null))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load identity.'))
      .finally(() => setLoading(false));
  }, [user.emailVerified]);

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Building your identity profile is available once your email is confirmed.
      </Alert>
    );
  }
  if (loading) return <LoadingRows variant="cards" rows={2} />;
  if (error) return <Alert tone="error">{error}</Alert>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Your identity</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            The more accurate signals you add, the better TwinID can tell what&rsquo;s really you.
          </p>
        </div>
        {snap && (
          <Badge tone={snap.signalCount >= 3 ? 'success' : 'primary'} glyph={false}>
            {snap.signalCount} signal{snap.signalCount === 1 ? '' : 's'}
          </Badge>
        )}
      </div>

      <DataPortability onImported={setSnap} />
      <ResumeUpload />

      {snap?.identity ? (
        <IdentityEditor snap={snap} onChange={setSnap} />
      ) : (
        <CreateIdentity onCreated={setSnap} />
      )}
    </div>
  );
}

type ImportPayload = {
  legalFirstName?: string;
  legalLastName?: string;
  emails?: string[];
  usernames?: string[];
  phones?: string[];
  cities?: Array<{ city: string; state?: string }>;
  employers?: Array<{ employerName: string; title?: string }>;
  schools?: Array<{ schoolName: string; degree?: string }>;
};

// Accept a raw import payload, an identity snapshot, or a full account export file.
function toImportPayload(json: Record<string, unknown>): ImportPayload {
  const snap = (json.identity ?? json) as Record<string, unknown> & {
    identity?: { legalFirstName?: string; legalLastName?: string };
  };
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  // Snapshot shape (has nested .identity + list arrays)?
  if (Array.isArray((json as { emails?: unknown }).emails) || (json as { identity?: unknown }).identity) {
    const s = json as never as {
      identity?: { legalFirstName?: string; legalLastName?: string };
      emails?: Array<{ email: string }>;
      aliases?: Array<{ aliasType: string; value: string }>;
      phones?: Array<{ phoneNumber: string }>;
      locations?: Array<{ city?: string | null; state?: string | null }>;
      employers?: Array<{ employerName: string; title?: string | null }>;
      schools?: Array<{ schoolName: string; degree?: string | null }>;
    };
    return {
      legalFirstName: s.identity?.legalFirstName,
      legalLastName: s.identity?.legalLastName,
      emails: arr<{ email: string }>(s.emails).map((e) => e.email),
      usernames: arr<{ aliasType: string; value: string }>(s.aliases)
        .filter((a) => a.aliasType === 'username' || a.aliasType === 'handle')
        .map((a) => a.value),
      phones: arr<{ phoneNumber: string }>(s.phones).map((p) => p.phoneNumber),
      cities: arr<{ city?: string | null; state?: string | null }>(s.locations)
        .filter((l) => l.city)
        .map((l) => ({ city: String(l.city), state: l.state ?? undefined })),
      employers: arr<{ employerName: string; title?: string | null }>(s.employers).map((e) => ({
        employerName: e.employerName,
        title: e.title ?? undefined,
      })),
      schools: arr<{ schoolName: string; degree?: string | null }>(s.schools).map((sc) => ({
        schoolName: sc.schoolName,
        degree: sc.degree ?? undefined,
      })),
    };
  }
  return snap as ImportPayload;
}

function DataPortability({ onImported }: { onImported: (s: IdentitySnapshot) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<{ emails: string[]; phones: string[] } | null>(null);

  async function exportData() {
    setBusy('export');
    setMsg(null);
    try {
      const data = await api.get<unknown>('/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `twinid-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({ tone: 'success', text: 'Your data was exported as JSON.' });
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Export failed.' });
    } finally {
      setBusy(null);
    }
  }

  async function importFile(file: File) {
    setBusy('import');
    setMsg(null);
    try {
      const json = JSON.parse(await file.text());
      const payload = toImportPayload(json);
      const snap = await api.post<IdentitySnapshot>('/identities/import', payload);
      onImported(snap);
      setMsg({ tone: 'success', text: 'Imported your data into this profile.' });
    } catch (e) {
      setMsg({
        tone: 'error',
        text: e instanceof ApiError ? e.message : 'Could not read that file. Expecting TwinID JSON.',
      });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function extract() {
    setBusy('parse');
    setMsg(null);
    try {
      const result = await api.post<{ emails: string[]; phones: string[] }>('/identities/parse-text', { text });
      setSuggestions(result);
      if (result.emails.length + result.phones.length === 0) {
        setMsg({ tone: 'error', text: 'No emails or phone numbers found in that text.' });
      }
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not parse that text.' });
    } finally {
      setBusy(null);
    }
  }

  async function importSuggestions() {
    if (!suggestions) return;
    setBusy('parse-import');
    setMsg(null);
    try {
      const snap = await api.post<IdentitySnapshot>('/identities/import', {
        emails: suggestions.emails,
        phones: suggestions.phones,
      });
      onImported(snap);
      setSuggestions(null);
      setText('');
      setMsg({ tone: 'success', text: 'Added the extracted details to your profile.' });
    } catch (e) {
      setMsg({
        tone: 'error',
        text: e instanceof ApiError ? e.message : 'Could not add those details. Please try again.',
      });
    } finally {
      setBusy(null);
    }
  }

  const found = suggestions ? suggestions.emails.length + suggestions.phones.length : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Import &amp; export</CardTitle>
        <CardDescription>
          Bring your data in from a file or résumé text, or download everything TwinID holds about
          you as JSON. Résumé parsing is text-only — we never process images.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy === 'export'} onClick={exportData}>
            Export my data (JSON)
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importFile(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            loading={busy === 'import'}
            onClick={() => fileRef.current?.click()}
          >
            Import from JSON
          </Button>
        </div>

        {/* Résumé paste — rendered inline, separated from the actions above by a hairline. */}
        <div className="space-y-2 border-t border-border pt-4">
          <label htmlFor="resume-text" className="block text-sm font-medium">
            Paste résumé / profile text to extract signals
          </label>
          <Textarea
            id="resume-text"
            className="h-24"
            placeholder="Paste text containing your emails and phone numbers…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div>
            <Button size="sm" loading={busy === 'parse'} disabled={!text.trim()} onClick={extract}>
              Extract
            </Button>
          </div>

          {suggestions && found > 0 && (
            <div className="space-y-2 rounded-md bg-muted/50 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Found {found}
              </p>
              <ul className="space-y-1 text-sm">
                {suggestions.emails.map((e) => (
                  <li key={e} className="truncate text-muted-foreground">
                    {e}
                  </li>
                ))}
                {suggestions.phones.map((p) => (
                  <li key={p} className="truncate text-muted-foreground">
                    {p}
                  </li>
                ))}
              </ul>
              <Button size="sm" loading={busy === 'parse-import'} onClick={importSuggestions}>
                Add these to my profile
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function CreateIdentity({ onCreated }: { onCreated: (s: IdentitySnapshot) => void }) {
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<IdentitySnapshot>('/identities', {
        legalFirstName: first || undefined,
        legalLastName: last || undefined,
      });
      onCreated(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your profile.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Start your profile</CardTitle>
        <CardDescription>Begin with your legal name. You can add more next.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="first" label="Legal first name" value={first} onChange={(e) => setFirst(e.target.value)} />
            <Field id="last" label="Legal last name" value={last} onChange={(e) => setLast(e.target.value)} />
          </div>
          <Button type="submit" size="sm" loading={loading}>
            Create profile
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function IdentityEditor({
  snap,
  onChange,
}: {
  snap: IdentitySnapshot;
  onChange: (s: IdentitySnapshot) => void;
}) {
  const id = snap.identity!.id;

  async function add(path: string, body: Record<string, unknown>) {
    const result = await api.post<IdentitySnapshot>(`/identities/${id}/${path}`, body);
    onChange(result);
  }
  async function remove(table: string, itemId: string) {
    const result = await api.del<IdentitySnapshot>(`/identities/${id}/${table}/${itemId}`);
    onChange(result);
  }

  return (
    <div className="space-y-6">
      <NameCard snap={snap} onChange={onChange} />

      <SignalCard
        title="Email addresses"
        description="Current and past emails help match accounts and breach records."
        items={snap.emails.map((e) => ({ id: e.id, label: e.email }))}
        fields={[{ name: 'email', placeholder: 'name@example.com', type: 'email' }]}
        onAdd={(v) => add('emails', v)}
        onRemove={(itemId) => remove('emails', itemId)}
      />

      <SignalCard
        title="Usernames & aliases"
        description="Handles, nicknames, and previous names you’ve used publicly."
        items={snap.aliases.map((a) => ({ id: a.id, label: `${a.value} (${a.aliasType})` }))}
        fields={[
          {
            name: 'aliasType',
            placeholder: 'Type',
            as: 'select',
            options: ['username', 'handle', 'nickname', 'previous_name'],
          },
          { name: 'value', placeholder: 'value' },
        ]}
        onAdd={(v) => add('aliases', v)}
        onRemove={(itemId) => remove('aliases', itemId)}
      />

      <SignalCard
        title="Phone numbers"
        description="Stored encrypted. Used to find listings that expose your number."
        items={snap.phones.map((p) => ({ id: p.id, label: p.phoneNumber }))}
        fields={[{ name: 'phoneNumber', placeholder: '+1 512 555 0123', type: 'tel' }]}
        onAdd={(v) => add('phones', v)}
        onRemove={(itemId) => remove('phones', itemId)}
      />

      <SignalCard
        title="Cities lived in"
        description="US cities. Helps disambiguate common names."
        items={snap.locations.map((l) => ({
          id: l.id,
          label: [l.city, l.state].filter(Boolean).join(', '),
        }))}
        fields={[
          { name: 'city', placeholder: 'City' },
          { name: 'state', placeholder: 'State (e.g. TX)' },
        ]}
        onAdd={(v) => add('locations', v)}
        onRemove={(itemId) => remove('locations', itemId)}
      />

      <SignalCard
        title="Employers"
        items={snap.employers.map((e) => ({
          id: e.id,
          label: [e.employerName, e.title].filter(Boolean).join(' — '),
        }))}
        fields={[
          { name: 'employerName', placeholder: 'Employer' },
          { name: 'title', placeholder: 'Title (optional)' },
        ]}
        onAdd={(v) => add('employers', v)}
        onRemove={(itemId) => remove('employers', itemId)}
      />

      <SignalCard
        title="Schools"
        items={snap.schools.map((s) => ({
          id: s.id,
          label: [s.schoolName, s.degree].filter(Boolean).join(' — '),
        }))}
        fields={[
          { name: 'schoolName', placeholder: 'School' },
          { name: 'degree', placeholder: 'Degree (optional)' },
        ]}
        onAdd={(v) => add('schools', v)}
        onRemove={(itemId) => remove('schools', itemId)}
      />
    </div>
  );
}

function NameCard({
  snap,
  onChange,
}: {
  snap: IdentitySnapshot;
  onChange: (s: IdentitySnapshot) => void;
}) {
  const identity = snap.identity!;
  const [first, setFirst] = useState(identity.legalFirstName ?? '');
  const [last, setLast] = useState(identity.legalLastName ?? '');
  const [preferred, setPreferred] = useState(identity.preferredName ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await api.patch<IdentitySnapshot>(`/identities/${identity.id}`, {
        legalFirstName: first || undefined,
        legalLastName: last || undefined,
        preferredName: preferred || undefined,
      });
      onChange(result);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your name.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Name</CardTitle>
        <CardDescription>Your legal name and how you’d like to be addressed.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="first" label="First" value={first} onChange={(e) => setFirst(e.target.value)} />
            <Field id="last" label="Last" value={last} onChange={(e) => setLast(e.target.value)} />
            <Field
              id="preferred"
              label="Preferred"
              value={preferred}
              onChange={(e) => setPreferred(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" size="sm" loading={saving}>
              Save name
            </Button>
            {saved && (
              <Badge tone="success" className="text-[11px]">
                Saved
              </Badge>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

interface FieldDef {
  name: string;
  placeholder: string;
  type?: string;
  as?: 'select';
  options?: string[];
}

function SignalCard({
  title,
  description,
  items,
  fields,
  onAdd,
  onRemove,
}: {
  title: string;
  description?: string;
  items: Array<{ id: string; label: string }>;
  fields: FieldDef[];
  onAdd: (values: Record<string, string>) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function confirmRemove(id: string) {
    setRemovingId(id);
    setError(null);
    try {
      await onRemove(id);
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove that signal.');
    } finally {
      setRemovingId(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = Object.fromEntries(
        Object.entries(values).filter(([, v]) => v.trim() !== ''),
      );
      // Default a select that wasn't touched to its first option.
      for (const f of fields) {
        if (f.as === 'select' && !payload[f.name] && f.options?.[0]) payload[f.name] = f.options[0];
      }
      await onAdd(payload);
      setValues({});
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add that.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          <Badge tone="neutral" glyph={false}>
            {items.length}
          </Badge>
        </div>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">
        {items.length > 0 ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {items.map((item) => (
              <li key={item.id} className="px-3 py-2 hover:bg-muted/60">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm">{item.label}</span>
                  {confirmId !== item.id && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      disabled={removingId !== null}
                      onClick={() => setConfirmId(item.id)}
                      aria-label={`Remove ${item.label}`}
                    >
                      Remove
                    </Button>
                  )}
                </div>
                {confirmId === item.id && (
                  <div className="mt-2 space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2.5">
                    <p className="text-xs text-muted-foreground">
                      Remove <span className="font-medium text-foreground">{item.label}</span> from
                      your profile? Future scans stop using it to match you, which can lower the
                      accuracy of your findings. The removal itself can&rsquo;t be undone, but you
                      can add the same signal again later.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        variant="destructive"
                        size="sm"
                        loading={removingId === item.id}
                        onClick={() => confirmRemove(item.id)}
                      >
                        Remove signal
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={removingId !== null}
                        onClick={() => setConfirmId(null)}
                      >
                        Keep it
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing added yet.</p>
        )}

        {error && <Alert tone="error">{error}</Alert>}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          {fields.map((f) => (
            <div key={f.name} className="min-w-[8rem] flex-1">
              {f.as === 'select' ? (
                <Select
                  aria-label={f.placeholder}
                  className="w-full"
                  value={values[f.name] ?? f.options?.[0] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                >
                  {f.options?.map((o) => (
                    <option key={o} value={o}>
                      {o.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type={f.type ?? 'text'}
                  placeholder={f.placeholder}
                  aria-label={f.placeholder}
                  value={values[f.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                />
              )}
            </div>
          ))}
          <Button type="submit" size="sm" loading={busy}>
            Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
