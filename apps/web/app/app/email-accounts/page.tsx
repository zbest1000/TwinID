'use client';

import { useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { emailAccountsApi, type AccountHit, type EmailAccountLookupResult } from '../../../lib/api';
import { useBackgroundLookup } from '../../../lib/use-lookup';
import { safeHref } from '../../../lib/utils';
import { Button } from '../../../components/ui/button';
import { Field } from '../../../components/ui/field';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { EmptyState } from '../../../components/ui/empty-state';
import { LookupRunning } from '../../../components/lookup-running';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card';

function categoryBadge(category: string | null) {
  if (!category) return <Badge tone="neutral">account</Badge>;
  if (category === 'adult') return <Badge tone="danger">{category}</Badge>;
  if (category === 'security' || category === 'finance') return <Badge tone="warning">{category}</Badge>;
  return <Badge tone="neutral">{category}</Badge>;
}

export default function EmailAccountsPage() {
  const { user } = useAuth();
  const [email, setEmail] = useState(user.email ?? '');
  const lookup = useBackgroundLookup<EmailAccountLookupResult>({
    storageKey: 'twinid.lookup.email-accounts',
    start: (value) => emailAccountsApi.lookup(value),
  });
  const result = lookup.state === 'done' ? lookup.result : null;

  if (!user.emailVerified) {
    return (
      <EmptyState
        title="Verify your email first"
        description="Account discovery is a sensitive search, so it needs a verified account."
      />
    );
  }

  function onLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    void lookup.run(email.trim());
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Email accounts</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          See which online services your email address is registered with. We only check an address
          on your own profile, and this needs breach &amp; exposure consent. We only learn that an
          account exists — never any password or its contents.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onLookup} className="flex flex-wrap items-end gap-3">
            <Field
              label="Your email address"
              id="email"
              type="email"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="min-w-[18rem] flex-1"
              disabled={lookup.running}
            />
            <Button type="submit" loading={lookup.running} disabled={!email.trim() || lookup.running}>
              Find my accounts
            </Button>
          </form>
          {lookup.error && (
            <div className="mt-3">
              <Alert tone="error">{lookup.error}</Alert>
            </div>
          )}
          {lookup.state === 'cancelled' && (
            <div className="mt-3">
              <Alert tone="warning">Lookup cancelled.</Alert>
            </div>
          )}
        </CardContent>
      </Card>

      {lookup.running && (
        <LookupRunning label="Checking ~120 services for your email…" onCancel={lookup.cancel} />
      )}

      {result && (
        <Card>
          <CardHeader>
            <CardTitle>
              {result.accounts.length === 0
                ? `No accounts found for ${result.emailMasked}`
                : `${result.accounts.length} service${result.accounts.length === 1 ? '' : 's'} use ${result.emailMasked}`}
            </CardTitle>
            <CardDescription>
              {result.live
                ? 'Checked live against ~120 services. Visit any you no longer use to close the account.'
                : 'Demo results (offline provider). Configure a real backend to scan live.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {result.accounts.length === 0 ? (
              <EmptyState
                title="Nothing found"
                description="No checked service reports a registration for this address."
              />
            ) : (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {result.accounts.map((a: AccountHit) => (
                  <li
                    key={a.site}
                    className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.site}</p>
                      <div className="mt-1">{categoryBadge(a.category)}</div>
                    </div>
                    {a.url && (
                      <a
                        href={safeHref(a.url)}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-primary shrink-0 text-xs underline underline-offset-2"
                      >
                        Visit
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
