'use client';

import { useRef, useState } from 'react';
import { api, ApiError, type IdentityImportPayload, type IdentitySnapshot } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { useToast } from '../../../../components/ui/toast';
import { normalizeUsPhone } from './signal-kinds';

/** Downloads GET /account/export as a JSON file. */
export async function downloadAccountExport(): Promise<void> {
  const data = await api.get<unknown>('/account/export');
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `twinid-export-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ExportButton({
  label = 'Export',
  size = 'md',
  className,
}: {
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      size={size}
      className={className}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await downloadAccountExport();
          toast({ tone: 'success', title: 'Export downloaded', description: 'A JSON file with everything TwinID holds about you.' });
        } catch (e) {
          toast({ tone: 'error', title: 'Export failed', description: e instanceof ApiError ? e.message : 'Try again in a moment.' });
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}

// Accept a raw import payload, an identity snapshot, or a full account export file.
function toImportPayload(json: Record<string, unknown>): IdentityImportPayload {
  const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const root = (json.identity && typeof json.identity === 'object' && 'emails' in (json.identity as object)
    ? json.identity
    : json) as Record<string, unknown>;
  const looksLikeSnapshot = Array.isArray(root.emails) && root.emails.some((e) => e && typeof e === 'object');
  if (looksLikeSnapshot || (root.identity && typeof root.identity === 'object')) {
    const s = root as {
      identity?: { legalFirstName?: string; legalLastName?: string };
      emails?: unknown;
      aliases?: unknown;
      phones?: unknown;
      locations?: unknown;
      employers?: unknown;
      schools?: unknown;
      businesses?: unknown;
      properties?: unknown;
    };
    return {
      legalFirstName: s.identity?.legalFirstName ?? undefined,
      legalLastName: s.identity?.legalLastName ?? undefined,
      emails: arr<{ email: string }>(s.emails).map((e) => e.email).filter(Boolean),
      usernames: arr<{ aliasType: string; value: string }>(s.aliases)
        .filter((a) => a.aliasType === 'username' || a.aliasType === 'handle')
        .map((a) => a.value),
      phones: arr<{ phoneNumber: string }>(s.phones).map((p) => p.phoneNumber).filter(Boolean),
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
      // Server-assigned fields are dropped; nulls become "not provided".
      businesses: arr<Record<string, unknown>>(s.businesses)
        .filter((b) => typeof b.legalName === 'string' && b.legalName)
        .map((b) => clean(b, ['legalName', 'dbaName', 'state', 'entityType', 'role', 'usesHomeAddress', 'website']) as { legalName: string }),
      properties: arr<Record<string, unknown>>(s.properties)
        .filter((x) => typeof x.addressLine1 === 'string' && x.addressLine1 && x.city && x.relationship)
        .map(
          (x) =>
            clean(x, ['addressLine1', 'city', 'state', 'postalCode', 'relationship', 'isPrimaryResidence']) as {
              addressLine1: string;
              city: string;
              relationship: string;
            },
        ),
    };
  }
  return root as IdentityImportPayload;
}

const n = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Keeps only the listed keys that have a value. */
function clean(o: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (o[k] !== null && o[k] !== undefined && o[k] !== '') out[k] = o[k];
  return out;
}

/** Drops everything already on the profile so the import only ever appends new details. */
function onlyNew(p: IdentityImportPayload, snap: IdentitySnapshot | null) {
  const has = <T,>(list: T[] | undefined, keyOf: (x: T) => string, existing: Set<string>) => {
    const seen = new Set(existing);
    return (list ?? []).filter((x) => {
      const k = keyOf(x);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const s = snap;
  const payload: IdentityImportPayload = {
    emails: has(p.emails, n, new Set(s?.emails.map((e) => n(e.email)))),
    usernames: has(p.usernames, n, new Set(s?.aliases.map((a) => n(a.value)))),
    phones: has(
      p.phones,
      (x) => normalizeUsPhone(x) ?? n(x),
      new Set(s?.phones.map((x) => normalizeUsPhone(x.phoneNumber) ?? n(x.phoneNumber))),
    ),
    cities: has(p.cities, (c) => `${n(c.city)}|${n(c.state)}`, new Set(s?.locations.map((l) => `${n(l.city)}|${n(l.state)}`))),
    employers: has(p.employers, (e) => n(e.employerName), new Set(s?.employers.map((e) => n(e.employerName)))),
    schools: has(p.schools, (x) => n(x.schoolName), new Set(s?.schools.map((x) => n(x.schoolName)))),
    businesses: has(
      p.businesses,
      (b) => `${n(b.legalName)}|${n(b.state as string)}`,
      new Set((s?.businesses ?? []).map((b) => `${n(b.legalName)}|${n(b.state)}`)),
    ),
    properties: has(
      p.properties,
      (x) => `${n(x.addressLine1)}|${n(x.city)}`,
      new Set((s?.properties ?? []).map((x) => `${n(x.addressLine1)}|${n(x.city)}`)),
    ),
  };
  // A name is only used when there is no profile yet; the API never changes an existing name.
  if (!s?.identity) {
    payload.legalFirstName = p.legalFirstName;
    payload.legalLastName = p.legalLastName;
  }
  const total = (['emails', 'usernames', 'phones', 'cities', 'employers', 'schools', 'businesses', 'properties'] as const).reduce(
    (t, k) => t + (payload[k]?.length ?? 0),
    0,
  );
  const incoming = (['emails', 'usernames', 'phones', 'cities', 'employers', 'schools', 'businesses', 'properties'] as const).reduce(
    (t, k) => t + (p[k]?.length ?? 0),
    0,
  );
  return { payload, total, skipped: incoming - total };
}

const LABELS: Array<[keyof IdentityImportPayload, string, string]> = [
  ['emails', 'email', 'emails'],
  ['usernames', 'username', 'usernames'],
  ['phones', 'phone', 'phones'],
  ['cities', 'place', 'places'],
  ['employers', 'employer', 'employers'],
  ['schools', 'school', 'schools'],
  ['businesses', 'business', 'businesses'],
  ['properties', 'property', 'properties'],
];

/** Picks a TwinID JSON file, shows exactly what will be added, and imports only on confirm. */
export function ImportButton({
  snap,
  onImported,
  className,
}: {
  snap: IdentitySnapshot | null;
  onImported: (s: IdentitySnapshot) => void;
  className?: string;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<{ file: string; payload: IdentityImportPayload; total: number; skipped: number } | null>(null);

  async function pick(file: File) {
    try {
      const json = JSON.parse(await file.text());
      if (!json || typeof json !== 'object') throw new Error('bad');
      const { payload, total, skipped } = onlyNew(toImportPayload(json), snap);
      const nameOnly = !snap?.identity && (payload.legalFirstName || payload.legalLastName);
      if (total === 0 && !nameOnly) {
        toast({
          tone: 'info',
          title: 'Nothing new to import',
          description: skipped ? `All ${skipped} details in ${file.name} are already on your profile.` : `We found no details in ${file.name}.`,
        });
        return;
      }
      setPlan({ file: file.name, payload, total, skipped });
    } catch {
      toast({ tone: 'error', title: 'Could not read that file', description: 'Choose a TwinID JSON export or import file.' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const summary = plan
    ? LABELS.map(([k, one, many]) => {
        const c = (plan.payload[k] as unknown[] | undefined)?.length ?? 0;
        return c ? `${c} ${c === 1 ? one : many}` : null;
      }).filter(Boolean)
    : [];

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void pick(f);
        }}
      />
      <Button variant="outline" className={className} onClick={() => fileRef.current?.click()}>
        Import
      </Button>
      <ConfirmDialog
        open={plan !== null}
        onClose={() => setPlan(null)}
        title="Add these details to your profile?"
        item={
          <span>
            <span className="font-mono">{plan?.file}</span>
            <span className="mt-1 block text-muted-foreground">
              {summary.length ? summary.join(', ') : 'Your name'}
              {plan?.skipped ? ` · ${plan.skipped} already on your profile, skipped` : ''}
            </span>
          </span>
        }
        consequence={
          snap?.identity
            ? 'Adds only the new details listed above. Nothing on your profile is changed or removed, and your name stays as it is.'
            : 'Creates your profile from this file with the details listed above.'
        }
        reversibility={{ reversible: true, text: 'Remove any added detail from its list on this page.' }}
        next="The details are used from your next scan."
        confirmLabel={plan && plan.total ? `Add ${plan.total} detail${plan.total === 1 ? '' : 's'}` : 'Create profile'}
        onConfirm={async () => {
          if (!plan) return;
          try {
            const result = await api.post<IdentitySnapshot>('/identities/import', plan.payload);
            onImported(result);
            toast({ tone: 'success', title: plan.total ? `Imported ${plan.total} details` : 'Profile created' });
          } catch (e) {
            throw new Error(e instanceof ApiError ? e.message : 'The import did not go through. Nothing was changed.');
          }
        }}
      />
    </>
  );
}
