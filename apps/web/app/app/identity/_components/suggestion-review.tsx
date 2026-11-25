'use client';

import { useMemo, useState } from 'react';
import { ApiError, type IdentitySnapshot } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { useToast } from '../../../../components/ui/toast';
import { formatUsPhone, normalizeUsPhone, type SignalKind } from './signal-kinds';

export interface Extracted {
  names?: string[];
  emails: string[];
  phones: string[];
  employers?: string[];
  schools?: string[];
}

interface Suggestion {
  key: string;
  group: string;
  kind: SignalKind;
  display: string;
  body: Record<string, unknown> | null;
  /** Why it can't be added, when body is null. */
  blocked?: string;
  onProfile: boolean;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

function build(ex: Extracted, snap: IdentitySnapshot): Suggestion[] {
  const fullName = norm([snap.identity?.legalFirstName, snap.identity?.legalLastName].filter(Boolean).join(' '));
  const aliasSet = new Set(snap.aliases.map((a) => norm(a.value)));
  const emailSet = new Set(snap.emails.map((e) => norm(e.email)));
  const phoneSet = new Set(snap.phones.map((p) => normalizeUsPhone(p.phoneNumber) ?? p.phoneNumber));
  const empSet = new Set(snap.employers.map((e) => norm(e.employerName)));
  const schoolSet = new Set(snap.schools.map((s) => norm(s.schoolName)));
  const out: Suggestion[] = [];

  for (const n of ex.names ?? []) {
    const onProfile = norm(n) === fullName || aliasSet.has(norm(n));
    out.push({ key: `n:${n}`, group: 'Names', kind: 'aliases', display: n, body: { aliasType: 'nickname', value: n }, onProfile });
  }
  for (const e of ex.emails) {
    out.push({ key: `e:${e}`, group: 'Emails', kind: 'emails', display: e, body: { email: e }, onProfile: emailSet.has(norm(e)) });
  }
  for (const p of ex.phones) {
    const e164 = normalizeUsPhone(p);
    out.push({
      key: `p:${p}`,
      group: 'Phones',
      kind: 'phones',
      display: e164 ? formatUsPhone(e164) : p,
      body: e164 ? { phoneNumber: e164, countryCode: 'US' } : null,
      blocked: e164 ? undefined : 'Not a US number, so it can’t be matched yet',
      onProfile: !!e164 && phoneSet.has(e164),
    });
  }
  for (const e of ex.employers ?? []) {
    out.push({ key: `w:${e}`, group: 'Work', kind: 'employers', display: e, body: { employerName: e }, onProfile: empSet.has(norm(e)) });
  }
  for (const s of ex.schools ?? []) {
    out.push({ key: `s:${s}`, group: 'Schools', kind: 'schools', display: s, body: { schoolName: s }, onProfile: schoolSet.has(norm(s)) });
  }
  return out;
}

/**
 * Review step for extracted details. Each suggestion is added only when the user
 * clicks Add (or Add all); nothing is saved automatically. Items already on the profile
 * are shown as such and skipped.
 */
export function SuggestionReview({
  source,
  extracted,
  snap,
  onAdd,
  onDismiss,
}: {
  /** "résumé.pdf" or "pasted text". */
  source: string;
  extracted: Extracted;
  snap: IdentitySnapshot;
  onAdd: (kind: SignalKind, body: Record<string, unknown>) => Promise<void>;
  onDismiss: () => void;
}) {
  const { toast } = useToast();
  const items = useMemo(() => build(extracted, snap), [extracted, snap]);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [bulk, setBulk] = useState(false);

  const addable = items.filter((i) => i.body && !i.onProfile);
  const groups = Array.from(new Set(items.map((i) => i.group)));

  async function addOne(s: Suggestion): Promise<boolean> {
    if (!s.body) return false;
    setBusy((b) => new Set(b).add(s.key));
    setFailed(({ [s.key]: _drop, ...rest }) => rest);
    try {
      await onAdd(s.kind, s.body);
      return true;
    } catch (e) {
      setFailed((f) => ({ ...f, [s.key]: e instanceof ApiError ? e.message : 'Could not add this one.' }));
      return false;
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(s.key);
        return n;
      });
    }
  }

  async function addAll() {
    setBulk(true);
    let ok = 0;
    for (const s of addable) if (await addOne(s)) ok++;
    setBulk(false);
    const bad = addable.length - ok;
    toast({
      tone: bad ? 'error' : 'success',
      title: ok ? `Added ${ok} detail${ok === 1 ? '' : 's'} to your profile` : 'Nothing was added',
      description: bad ? `${bad} could not be added. See the list for why.` : 'Used from your next scan.',
    });
  }

  if (items.length === 0) {
    return (
      <div className="rounded-md border border-border p-3 text-13">
        <p className="font-medium text-foreground">We found no details in {source}</p>
        <p className="mt-0.5 text-muted-foreground">Add them by hand in the lists on this page instead.</p>
        <Button variant="link" className="mt-1" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    );
  }

  return (
    <section aria-label="Details found" className="rounded-md border border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-13 font-medium text-foreground">
            Found <span className="font-mono tabular-nums">{items.length}</span> in {source}
          </p>
          <p className="text-xs text-muted-foreground">Add only the ones that are yours. Nothing is saved until you do.</p>
        </div>
        <Button size="sm" variant="outline" onClick={addAll} loading={bulk} disabled={addable.length === 0}>
          {addable.length ? `Add all ${addable.length}` : 'All added'}
        </Button>
      </div>
      <div className="divide-y divide-border">
        {groups.map((g) => (
          <div key={g} className="px-3 py-2">
            <p className="mb-1 text-xs font-medium text-subtle-foreground">{g}</p>
            <ul className="space-y-0.5">
              {items
                .filter((i) => i.group === g)
                .map((s) => (
                  <li key={s.key} className="flex min-h-9 items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-13 text-foreground">{s.display}</p>
                      {(s.blocked || failed[s.key]) && (
                        <p className="text-xs text-muted-foreground">{failed[s.key] ?? s.blocked}</p>
                      )}
                    </div>
                    {s.onProfile ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <span aria-hidden className="text-resolved">✓</span> On profile
                      </span>
                    ) : s.body ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-primary max-sm:min-h-11"
                        loading={busy.has(s.key)}
                        disabled={bulk && !busy.has(s.key)}
                        onClick={() => void addOne(s)}
                        aria-label={`Add ${s.display}`}
                      >
                        Add
                      </Button>
                    ) : null}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-border px-3 py-1.5">
        <Button variant="link" onClick={onDismiss}>
          Done reviewing
        </Button>
      </div>
    </section>
  );
}
