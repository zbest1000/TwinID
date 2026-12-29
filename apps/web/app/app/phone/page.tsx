'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  lookupProfileApi,
  phoneApi,
  type PhoneLookupResult,
  type PhoneLookupSource,
} from '../../../lib/api';
import { useBackgroundLookup } from '../../../lib/use-lookup';
import { confidenceWord, severityForRisk } from '../../../lib/severity';
import { safeHref } from '../../../lib/utils';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  PageHeader,
  SeverityBadge,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  buttonClasses,
  useToast,
} from '../../../components/ui';
import { LookupRunning } from '../../../components/lookup-running';
import { VerifyGate } from '../alerts/_components/verify-gate';
import { ComingSoon } from '../../../components/coming-soon';
import { useFeatures } from '../../../lib/features';
import { LoadingRows } from '../../../components/ui/skeleton';
import { formatUs, phoneProblem, usDigits } from './_components/phone-utils';

type RemovalState = { kind: 'requested' };

const SOURCE_TYPE: Record<string, string> = {
  broker: 'Data broker',
  people_search: 'People-search site',
  search: 'Search result',
  search_engine: 'Search engine',
};

const PAGE = 10;

function PhoneLookupPageContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState(false);
  const [attest, setAttest] = useState(false);
  const [profilePhones, setProfilePhones] = useState<string[] | null>(null);
  const [removal, setRemoval] = useState<Record<string, RemovalState>>({});
  const [confirming, setConfirming] = useState<PhoneLookupSource | null>(null);
  const [showAll, setShowAll] = useState(false);

  const lookup = useBackgroundLookup<PhoneLookupResult>({
    storageKey: 'twinid.lookup.phone',
    start: (p) => phoneApi.lookup(p, attest),
  });
  const result = lookup.state === 'done' ? lookup.result : null;

  useEffect(() => {
    if (!user.emailVerified) return;
    lookupProfileApi
      .snapshot()
      .then((s) => {
        const nums = (s?.phones ?? []).map((p) => usDigits(p.phoneNumber)).filter((d): d is string => Boolean(d));
        setProfilePhones([...new Set(nums)]);
      })
      .catch(() => setProfilePhones([]));
  }, [user.emailVerified]);

  const digits = usDigits(phone);
  const problem = phoneProblem(phone);
  const onProfile = Boolean(digits && profilePhones?.includes(digits));
  // Ask for the attestation up front when we can tell the number is new, and always
  // when the API says so (profile list unavailable or out of date).
  const needsAttest =
    Boolean(digits) && (lookup.errorCode === 'phone_attestation_required' || (profilePhones !== null && !onProfile));

  useEffect(() => {
    setAttest(false);
  }, [digits]);

  const sources = useMemo(
    () => [...(result?.sources ?? [])].sort((a, b) => b.riskScore - a.riskScore),
    [result],
  );

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Phone lookup" description="See which data brokers list your phone number." />
        <VerifyGate feature="phone lookup" reason="Checking a phone number is a sensitive search, so it needs a confirmed account." />
      </div>
    );
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!digits || (needsAttest && !attest)) return;
    setRemoval({});
    setShowAll(false);
    void lookup.run(`+1${digits}`);
  }

  async function requestRemoval(source: PhoneLookupSource) {
    await phoneApi.requestRemoval(source.findingId); // ConfirmDialog shows a thrown error inline
    setRemoval((r) => ({ ...r, [source.findingId]: { kind: 'requested' } }));
    toast({
      tone: 'success',
      title: `Removal request prepared for ${source.sourceName ?? 'this listing'}`,
      description: 'Review and send it from Actions.',
      action: { label: 'Open Actions', onClick: () => (window.location.href = '/app/actions') },
    });
  }

  const consentError = lookup.error && /consent/i.test(lookup.error);
  const fieldError =
    touched && problem
      ? problem
      : lookup.state === 'error' && lookup.errorCode !== 'phone_attestation_required' && !consentError && lookup.error && /US/.test(lookup.error)
        ? lookup.error
        : undefined;
  const blockedByAttest = needsAttest && !attest;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Phone lookup"
        description="See which data brokers and people-search sites list your number, then request removal where you choose."
      />

      <Card className="p-4 sm:p-5">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="flex flex-wrap items-start gap-3">
            <Field
              label="Your phone number"
              id="phone"
              type="tel"
              inputMode="tel"
              placeholder="(512) 555-0199"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              onBlur={() => setTouched(true)}
              autoComplete="tel-national"
              hint="US numbers only (+1) for now. You can only check a number that is yours."
              error={fieldError}
              className="min-w-0 flex-1 basis-64"
              disabled={lookup.running}
            />
            <Button
              type="submit"
              className="sm:mt-[26px]"
              loading={lookup.running}
              disabled={lookup.running || !digits || blockedByAttest}
            >
              Check my number
            </Button>
          </div>

          {profilePhones && profilePhones.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-13">
              <span className="text-muted-foreground">On your profile:</span>
              {profilePhones.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setPhone(formatUs(d));
                    setTouched(true);
                  }}
                  disabled={lookup.running}
                  aria-pressed={digits === d}
                  className="hit-44 rounded-full border border-border px-2.5 font-mono text-xs leading-6 tabular-nums text-foreground hover:bg-surface-2 aria-pressed:border-control aria-pressed:bg-surface-2"
                >
                  {formatUs(d)}
                </button>
              ))}
            </div>
          )}

          {needsAttest && (
            <div className="rounded-md border border-border bg-surface-2 px-3.5 py-3">
              <p className="text-13 text-foreground">
                <span className="font-medium">This number is not on your profile yet.</span>{' '}
                <span className="text-muted-foreground">
                  TwinID only checks your own details, so we need you to confirm it is yours. Confirming adds it to your
                  profile (stored encrypted) and records your confirmation.
                </span>
              </p>
              <label htmlFor="attest" className="mt-2.5 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground sm:min-h-0">
                <Checkbox id="attest" checked={attest} onChange={(e) => setAttest(e.target.checked)} disabled={lookup.running} />
                This is my number
              </label>
            </div>
          )}
        </form>

        {lookup.state === 'error' && lookup.error && lookup.errorCode !== 'phone_attestation_required' && !fieldError && (
          <Alert
            tone="error"
            className="mt-4"
            action={
              consentError ? (
                <Link href="/app/consent" className={buttonClasses('outline', 'sm')}>
                  Review consent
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
          label="Checking data brokers for your number"
          startedAt={lookup.startedAt}
          stalled={lookup.state === 'stalled'}
          onCancel={() => void lookup.cancel()}
          onResume={lookup.resume}
        />
      )}

      {result && (
        <section aria-labelledby="results-title" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="min-w-0">
              <h2 id="results-title" className="text-sm font-semibold text-foreground">
                {sources.length === 0
                  ? `No listings found for ${result.phoneMasked}`
                  : `${sources.length} ${sources.length === 1 ? 'site lists' : 'sites list'} ${result.phoneMasked}`}
              </h2>
              <p className="mt-0.5 text-13 text-muted-foreground">
                We checked <span className="font-mono tabular-nums">{result.scannedSources}</span> data brokers you consented to.
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={lookup.reset}>
              Clear results
            </Button>
          </div>

          {sources.length === 0 ? (
            <EmptyState
              title="Nothing found for this number"
              description="None of the brokers we checked list it right now. Weekly monitoring keeps checking and alerts you if that changes."
              action={
                <Link href="/app/alerts" className={buttonClasses('outline', 'sm')}>
                  See monitoring
                </Link>
              }
            />
          ) : (
            <Card>
              <Table>
                <THead>
                  <TR>
                    <TH>Site</TH>
                    <TH>Risk</TH>
                    <TH className="hidden md:table-cell">Is it you?</TH>
                    <TH className="text-right">Next step</TH>
                  </TR>
                </THead>
                <TBody>
                  {(showAll ? sources : sources.slice(0, PAGE)).map((s) => {
                    const state = removal[s.findingId];
                    const name = s.sourceName ?? 'Unknown site';
                    return (
                      <TR key={s.findingId} className="align-top">
                        <TD className="max-w-0 min-w-[9rem]">
                          <p className="truncate text-13 font-medium text-foreground">{name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {SOURCE_TYPE[s.sourceType ?? ''] ?? s.sourceType ?? 'Listing'} ·{' '}
                            <a
                              href={safeHref(s.url)}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="text-primary hover:underline"
                            >
                              View listing<span className="sr-only"> on {name} (opens in a new tab)</span>
                            </a>
                          </p>
                        </TD>
                        <TD>
                          <SeverityBadge level={severityForRisk(s.riskScore)} />
                        </TD>
                        <TD className="hidden text-13 text-muted-foreground md:table-cell">
                          {confidenceWord(s.confidenceScore)}
                        </TD>
                        <TD className="text-right">
                          {state?.kind === 'requested' ? (
                            <Link href="/app/actions" className="inline-flex min-h-8 items-center gap-1.5 text-13 font-medium text-foreground hover:underline">
                              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="text-resolved">
                                <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                              Request prepared
                            </Link>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => setConfirming(s)}>
                              Request removal
                            </Button>
                          )}
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
              {sources.length > PAGE && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2.5 text-13 text-muted-foreground">
                  <span>
                    Showing <span className="font-mono tabular-nums">{showAll ? sources.length : PAGE}</span> of{' '}
                    <span className="font-mono tabular-nums">{sources.length}</span>, highest risk first
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
                    {showAll ? 'Show fewer' : `Show all ${sources.length}`}
                  </Button>
                </div>
              )}
            </Card>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        onConfirm={() => (confirming ? requestRemoval(confirming) : undefined)}
        title={`Prepare a removal request for ${confirming?.sourceName ?? 'this listing'}?`}
        item={
          confirming && (
            <>
              {confirming.sourceName ?? 'Listing'}
              <span className="block font-mono text-xs text-muted-foreground">{confirming.url}</span>
            </>
          )
        }
        consequence="We prepare the opt-out request and its steps, and save a dated capture of the listing as evidence. Nothing is sent to the site yet."
        reversibility={{ reversible: true, text: 'Nothing goes to the site until you approve it in Actions. If you do not approve it, nothing is sent.' }}
        next="Review and send it from Actions. The site decides whether to act; we re-check the listing and show you the result."
        confirmLabel="Prepare request"
      />
    </div>
  );
}

/** Offered only when this deployment really has the capability (GET /features); otherwise "Coming soon". */
export default function PhoneLookupPage() {
  const { features, ready } = useFeatures();
  if (ready && features.phoneLookup) return <PhoneLookupPageContent />;
  return (
    <div className="space-y-5">
      <PageHeader title="Phone lookup" description="See which data brokers and people-search sites list your number, then request removal where you choose." />
      {ready ? (
        <ComingSoon title="Phone lookup">
          Checking which data brokers and people-search sites list your phone number is not available yet. Your phone numbers on Your details are still used to score scan results.
        </ComingSoon>
      ) : (
        <LoadingRows variant="cards" rows={1} />
      )}
    </div>
  );
}
