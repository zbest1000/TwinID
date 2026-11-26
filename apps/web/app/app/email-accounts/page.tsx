'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { emailAccountsApi, lookupProfileApi, type EmailAccountLookupResult } from '../../../lib/api';
import { useBackgroundLookup } from '../../../lib/use-lookup';
import { safeHref } from '../../../lib/utils';
import { Alert, Button, Card, EmptyState, Field, PageHeader, buttonClasses } from '../../../components/ui';
import { LookupRunning } from '../../../components/lookup-running';
import { VerifyGate } from '../alerts/_components/verify-gate';
import { ComingSoon } from '../../../components/coming-soon';
import { useFeatures } from '../../../lib/features';
import { LoadingRows } from '../../../components/ui/skeleton';
import { categoryLabel, groupAccounts } from './_components/groups';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function EmailAccountsPageContent() {
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [profileEmails, setProfileEmails] = useState<string[] | null>(null);
  const lookup = useBackgroundLookup<EmailAccountLookupResult>({
    storageKey: 'twinid.lookup.email-accounts',
    start: (value) => emailAccountsApi.lookup(value),
  });
  const result = lookup.state === 'done' ? lookup.result : null;
  const groups = useMemo(() => groupAccounts(result?.accounts ?? []), [result]);

  useEffect(() => {
    if (!user.emailVerified) return;
    lookupProfileApi
      .snapshot()
      .then((s) => {
        const list = (s?.emails ?? [])
          .slice()
          .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
          .map((e) => e.email);
        setProfileEmails(list);
        // Only addresses on the profile can be checked, so start from the primary one.
        setEmail((cur) => cur || list[0] || '');
      })
      .catch(() => setProfileEmails([]));
  }, [user.emailVerified]);

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Email accounts" description="See which online services your email address is registered with." />
        <VerifyGate feature="email account lookup" reason="Checking where an email is registered is a sensitive search, so it needs a confirmed account." />
      </div>
    );
  }

  const value = email.trim();
  const invalid = value !== '' && !EMAIL_RE.test(value);
  const notOnProfile =
    !invalid && value !== '' && profileEmails !== null && profileEmails.length > 0 && !profileEmails.some((e) => e.toLowerCase() === value.toLowerCase());
  const fieldError = touched && invalid ? 'Enter a full email address, like you@example.com.' : undefined;
  const consentError = lookup.error && /consent/i.test(lookup.error);
  const profileError = lookup.error && /profile/i.test(lookup.error);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!value || invalid) return;
    void lookup.run(value);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Email accounts"
        description="See which online services your email address is registered with, and what to do about each."
      />

      <Card className="p-4 sm:p-5">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="flex flex-wrap items-start gap-3">
            <Field
              label="Your email address"
              id="email"
              type="email"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setTouched(true)}
              autoComplete="email"
              hint="Only addresses on your profile can be checked. We learn only that an account exists, never its password or contents."
              error={fieldError}
              className="min-w-0 flex-1 basis-64"
              disabled={lookup.running}
            />
            <Button type="submit" className="sm:mt-[26px]" loading={lookup.running} disabled={lookup.running || !value || invalid}>
              Find my accounts
            </Button>
          </div>

          {profileEmails && profileEmails.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-13">
              <span className="text-muted-foreground">On your profile:</span>
              {profileEmails.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEmail(e)}
                  disabled={lookup.running}
                  aria-pressed={value.toLowerCase() === e.toLowerCase()}
                  className="hit-44 max-w-full truncate rounded-full border border-border px-2.5 font-mono text-xs leading-6 text-foreground hover:bg-surface-2 aria-pressed:border-control aria-pressed:bg-surface-2"
                >
                  {e}
                </button>
              ))}
            </div>
          )}

          {notOnProfile && (
            <p className="text-13 text-muted-foreground">
              That address is not on your profile, so it cannot be checked.{' '}
              <Link href="/app/identity" className="font-medium text-primary hover:underline">
                Add it to your profile
              </Link>{' '}
              first.
            </p>
          )}
        </form>

        {lookup.state === 'error' && lookup.error && (
          <Alert
            tone="error"
            className="mt-4"
            action={
              consentError ? (
                <Link href="/app/consent" className={buttonClasses('outline', 'sm')}>
                  Review consent
                </Link>
              ) : profileError ? (
                <Link href="/app/identity" className={buttonClasses('outline', 'sm')}>
                  Open profile
                </Link>
              ) : undefined
            }
          >
            {lookup.error}
          </Alert>
        )}
        {lookup.state === 'cancelled' && (
          <Alert tone="info" className="mt-4">
            Lookup cancelled. Nothing new was saved.
          </Alert>
        )}
      </Card>

      {(lookup.running || lookup.state === 'stalled') && (
        <LookupRunning
          label="Checking about 120 services for your email"
          startedAt={lookup.startedAt}
          stalled={lookup.state === 'stalled'}
          onCancel={() => void lookup.cancel()}
          onResume={lookup.resume}
        />
      )}

      {result && (
        <section aria-labelledby="accounts-title" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 id="accounts-title" className="text-sm font-semibold text-foreground">
                {result.accounts.length === 0
                  ? `No accounts found for ${result.emailMasked}`
                  : `${result.accounts.length} ${result.accounts.length === 1 ? 'service uses' : 'services use'} ${result.emailMasked}`}
              </h2>
              {result.accounts.length > 0 && (
                <p className="mt-0.5 text-13 text-muted-foreground">
                  Grouped by what they hold. Start at the top: those matter most if they are taken over.
                </p>
              )}
            </div>
            <Button variant="ghost" size="sm" onClick={lookup.reset}>
              Clear results
            </Button>
          </div>

          {!result.live && (
            <Alert tone="info" title="Example results">
              No live account-lookup service is connected in this environment, so these are sample results, not a real
              check of your address.
            </Alert>
          )}

          {result.accounts.length === 0 ? (
            <EmptyState
              title="No registrations found"
              description="None of the services we checked report an account for this address. That covers about 120 popular sites, not the whole internet."
              action={
                <Link href="/app/password" className={buttonClasses('outline', 'sm')}>
                  Check a password instead
                </Link>
              }
            />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
              {groups.map(({ group, items }) => (
                <section
                  key={group.key}
                  aria-labelledby={`g-${group.key}`}
                  className="min-w-0 rounded-lg border border-border bg-surface-1"
                >
                  <div className="px-4 pb-3 pt-3.5">
                    <h3 id={`g-${group.key}`} className="flex items-baseline gap-2 text-sm font-semibold text-foreground">
                      {group.title}
                      <span className="font-mono text-xs font-normal tabular-nums text-subtle-foreground">{items.length}</span>
                    </h3>
                    <p className="mt-0.5 text-13 text-muted-foreground">{group.why}</p>
                    <p className="mt-2.5 rounded-md bg-surface-2 px-3 py-2 text-13 text-foreground">
                      <span className="font-medium">Next step: </span>
                      {group.step}
                    </p>
                  </div>
                  <ul className="divide-y divide-border border-t border-border">
                    {items.map((a) => (
                      <li key={a.site} className="flex items-center justify-between gap-3 px-4 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-13 text-foreground">{a.site}</p>
                          <p className="text-xs text-muted-foreground">{categoryLabel(a.category)}</p>
                        </div>
                        {a.url ? (
                          <a
                            href={safeHref(a.url)}
                            target="_blank"
                            rel="noreferrer noopener"
                            className={buttonClasses('ghost', 'sm', 'shrink-0')}
                          >
                            Go to site<span className="sr-only">: {a.site} (opens in a new tab)</span>
                          </a>
                        ) : (
                          <span className="shrink-0 text-xs text-subtle-foreground">No link</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** Offered only when this deployment really has the capability (GET /features); otherwise "Coming soon". */
export default function EmailAccountsPage() {
  const { features, ready } = useFeatures();
  if (ready && features.accountLookup) return <EmailAccountsPageContent />;
  return (
    <div className="space-y-5">
      <PageHeader title="Email accounts" description="See which online services your email address is registered with." />
      {ready ? (
        <ComingSoon title="Email account lookup">
          Checking which online services your email address is registered with is not available yet. Breach checks for your email addresses still run with each scan you allow.
        </ComingSoon>
      ) : (
        <LoadingRows variant="cards" rows={1} />
      )}
    </div>
  );
}
