'use client';

import Link from 'next/link';
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, SeverityGlyph, Skeleton, buttonClasses } from '../../../../components/ui';
import { CONSENT_COPY, CONSENT_ORDER, SIGNALS_NEEDED, type SetupState } from '../../_components/use-setup';

/** "What a scan checks" — driven by the user's consent categories and profile signals. */
export function ScanScope({ setup }: { setup: SetupState }) {
  const { signals, consents, identityError, consentError, loading, reload } = setup;
  const granted = consents?.filter((c) => c.granted) ?? [];

  return (
    <Card>
      <CardHeader
        action={
          <Link href="/app/consent" className={buttonClasses('link')}>
            Change
          </Link>
        }
      >
        <CardTitle variant="label">What this scan checks</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div role="status" aria-busy="true" className="space-y-3">
            <span className="sr-only">Loading…</span>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-5 w-2/3" />
            ))}
          </div>
        ) : (
          <>
            {consentError ? (
              <Alert
                tone="error"
                title="Consent settings did not load"
                action={
                  <Button variant="outline" size="sm" onClick={() => void reload()}>
                    Retry
                  </Button>
                }
              >
                {consentError}
              </Alert>
            ) : (
              <ul className="divide-y divide-border">
                {CONSENT_ORDER.map((cat) => {
                  const on = consents?.find((c) => c.category === cat)?.granted ?? false;
                  const copy = CONSENT_COPY[cat];
                  return (
                    <li key={cat} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span className="mt-1">
                        <SeverityGlyph level={on ? 'resolved' : 'low'} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={on ? 'text-sm font-medium text-foreground' : 'text-sm text-muted-foreground'}>
                          {copy.label}
                        </p>
                        <p className="text-xs text-subtle-foreground">{copy.detail}</p>
                      </div>
                      <span className={on ? 'text-xs font-medium text-resolved' : 'text-xs text-subtle-foreground'}>
                        {on ? 'Included' : 'Off'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="rounded-md bg-surface-2 px-3 py-2.5 text-13 text-muted-foreground">
              {identityError ? (
                <span>Your profile could not be loaded, so we cannot show which details the scan uses.</span>
              ) : (
                <>
                  We search with the{' '}
                  <span className="font-mono tabular-nums text-foreground">{signals ?? '—'}</span>{' '}
                  {signals === 1 ? 'detail' : 'details'} on your{' '}
                  <Link href="/app/identity" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
                    profile
                  </Link>{' '}
                  (name, emails, phones, usernames, places). More details mean fewer false matches.
                </>
              )}
            </div>
            {!consentError && granted.length > 0 && (
              <p className="text-xs text-subtle-foreground">
                A scan only looks. It does not contact anyone or send any request; you decide what happens to each finding.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export interface Prereq {
  key: string;
  label: string;
  href: string;
  cta: string;
}

/** What still blocks a scan, as concrete next steps. Empty when ready (or unknown). */
export function scanPrereqs(setup: SetupState, emailVerified: boolean): Prereq[] {
  const out: Prereq[] = [];
  if (!emailVerified) out.push({ key: 'email', label: 'Confirm your email address', href: '/app', cta: 'See the banner above' });
  if (setup.signals !== null && setup.signals < SIGNALS_NEEDED) {
    out.push({
      key: 'signals',
      label: `Add identity details: ${setup.signals} added (${SIGNALS_NEEDED} needed)`,
      href: '/app/identity',
      cta: 'Add details',
    });
  }
  if (setup.consents !== null && !setup.consents.some((c) => c.granted)) {
    out.push({ key: 'consent', label: 'Choose at least one kind of source we may check', href: '/app/consent', cta: 'Choose sources' });
  }
  return out;
}

export function PrereqList({ items }: { items: Prereq[] }) {
  if (items.length === 0) return null;
  return (
    <Alert tone="info" title="Before you can scan">
      <ul className="mt-1.5 space-y-2">
        {items.map((p) => (
          <li key={p.key} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-foreground">{p.label}</span>
            {p.key !== 'email' ? (
              <Link href={p.href} className={buttonClasses('outline', 'sm')}>
                {p.cta}
              </Link>
            ) : (
              <span className="text-xs text-subtle-foreground">{p.cta}</span>
            )}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
