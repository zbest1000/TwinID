'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { ApiError, billingApi, type BillingStatus } from '../../../lib/api';
import {
  Alert,
  Button,
  ConfirmDialog,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui';
import { PlanCard } from './_components/plan-card';
import { ComingSoon } from '../../../components/coming-soon';
import { useFeatures, type Features } from '../../../lib/features';
import { VerifyGate } from '../alerts/_components/verify-gate';

type Dialog = 'upgrade' | 'cancel' | 'concierge' | null;

/** What every account can use today. Plan type does not gate any of it yet (no
 *  entitlement checks exist in the API), so the comparison must not imply otherwise.
 *  Lookups this deployment does not have are left out rather than promised. */
function includedToday(f: Features): string[] {
  const checks = [f.phoneLookup && 'phone lookup', f.accountLookup && 'email-account lookup', 'password checkup'].filter(
    (x): x is string => Boolean(x),
  );
  const checksLine: string = checks.length === 1 ? checks[0]! : `${checks.slice(0, -1).join(', ')} and ${checks[checks.length - 1]}`;
  return [
    'Scans of the sources you consent to, with a confidence and risk score per result',
    'Guided removal requests with evidence, deadlines and re-checks',
    'Weekly monitoring, alerts and the weekly report',
    checksLine.charAt(0).toUpperCase() + checksLine.slice(1),
  ];
}

/** Planned paid tiers, described only by what is real or clearly planned. */
const PRO_PLANNED = [
  'Everything in Free',
  'Cancel any time on this page, in one step',
  'Your results and history stay if you cancel',
];
const CONCIERGE_PLANNED = ['A specialist works your removal requests for you', 'You still approve every request before it is sent'];

function errText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

export default function BillingPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { features, ready: featuresReady } = useFeatures();
  const paidPlans = features.billing.paidPlans;
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [checkoutReturn, setCheckoutReturn] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await billingApi.status());
      setError(null);
    } catch (e) {
      setError(errText(e, 'We could not load your billing details.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user.emailVerified) void load();
    else setLoading(false);
  }, [user.emailVerified, load]);

  // ?success=1 only marks a return from checkout. The confirmation is gated on the
  // freshly loaded status actually being paid — the URL alone proves nothing.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('success') === '1') setCheckoutReturn(true);
  }, []);
  useEffect(() => {
    if (checkoutReturn && status?.planType === 'paid') {
      toast({ tone: 'success', title: 'You are on TwinID Pro', description: 'Thanks for upgrading.' });
      setCheckoutReturn(false);
      window.history.replaceState(null, '', '/app/billing');
    }
  }, [checkoutReturn, status, toast]);

  async function upgrade() {
    const result = await billingApi.checkout(); // ConfirmDialog shows a thrown error inline
    if (result.simulated) {
      setStatus(await billingApi.status());
      toast({ tone: 'success', title: 'You are on TwinID Pro', description: 'Test mode: no card was charged.' });
    } else {
      window.location.href = result.url;
    }
  }

  async function cancelPlan() {
    setStatus(await billingApi.cancel());
    toast({ tone: 'success', title: 'Your plan is now Free', description: 'Your results and history are kept.' });
  }

  async function addConcierge() {
    setStatus(await billingApi.concierge());
    toast({ tone: 'success', title: 'Concierge added to your account' });
  }

  async function openPortal() {
    setPortalBusy(true);
    try {
      const { url } = await billingApi.portal();
      if (/^https:\/\//.test(url) || url.startsWith('/')) window.location.href = url;
      else throw new Error('The billing portal link was not valid.');
    } catch (e) {
      toast({ tone: 'error', title: 'Could not open billing management', description: errText(e, 'Try again.') });
      setPortalBusy(false);
    }
  }

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Billing" description="Your plan, what it includes, and how to change it." />
        <VerifyGate feature="billing" reason="Plans are tied to a confirmed account." />
      </div>
    );
  }

  const isPaid = status?.planType === 'paid';
  const included = includedToday(features);
  const price = status ? `$${status.priceMonthly}` : '';
  const concierge = status ? `$${status.conciergePrice}` : '';
  const simulated = status?.simulated ?? false;
  // In stub mode the portal just points back to this page, so only offer it for real billing.
  const portalUseful = Boolean(status && paidPlans && !simulated && isPaid);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Billing"
        description={
          paidPlans || isPaid
            ? 'Your plan, what it includes, and how to change it. Cancelling is one step, on this page.'
            : 'Your plan and what it includes.'
        }
        actions={
          portalUseful ? (
            <Button variant="outline" onClick={openPortal} loading={portalBusy}>
              Manage billing
            </Button>
          ) : undefined
        }
      />

      {(loading && !status) || !featuresReady ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-24 rounded-lg" />
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-72 rounded-lg" />
            ))}
          </div>
        </div>
      ) : error && !status ? (
        <Alert
          tone="error"
          title="We could not load your billing details"
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {error} Nothing about your plan was changed.
        </Alert>
      ) : status ? (
        <>
          {paidPlans && simulated && (
            <Alert tone="info" title="Test-mode demo: no payments are taken">
              This is a demo environment with no payment processor. Upgrading or adding Concierge changes your account
              right away, and no card is charged.
            </Alert>
          )}

          {/* Current state, in one line. */}
          <section
            aria-label="Current plan"
            className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg bg-surface-2 px-4 py-4 sm:px-5"
          >
            <div className="min-w-0">
              <p className="text-13 text-muted-foreground">Current plan</p>
              <p className="mt-0.5 text-base font-semibold text-foreground">
                {isPaid ? (
                  <>
                    TwinID Pro <span className="font-mono font-normal tabular-nums text-muted-foreground">· {price}/month</span>
                  </>
                ) : (
                  'Free'
                )}
              </p>
              <p className="mt-0.5 text-13 text-muted-foreground">
                {status.conciergePurchased ? 'Concierge is on your account.' : 'No add-ons.'} Billing email{' '}
                <span className="font-mono text-foreground">{user.email}</span>
              </p>
            </div>
            {isPaid ? (
              <Button variant="outline" onClick={() => setDialog('cancel')}>
                Cancel Pro
              </Button>
            ) : paidPlans ? (
              <Button onClick={() => setDialog('upgrade')}>Upgrade to Pro</Button>
            ) : null}
          </section>

          {paidPlans ? (
          <section aria-labelledby="plans-title" className="space-y-3">
            <div>
              <h2 id="plans-title" className="text-sm font-semibold text-foreground">
                Compare plans
              </h2>
              <p className="mt-0.5 text-13 text-muted-foreground">
                Plans do not limit features yet. Everything in TwinID works on Free today, and Pro does not unlock
                anything extra in this version.
              </p>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <PlanCard
                name="Free"
                price="$0"
                cadence="forever"
                current={!isPaid}
                summary="Every feature TwinID has today."
                points={included}
                action={
                  isPaid ? (
                    <Button variant="ghost" className="w-full" onClick={() => setDialog('cancel')}>
                      Switch to Free
                    </Button>
                  ) : (
                    <p className="text-center text-13 text-muted-foreground">You are on this plan</p>
                  )
                }
              />
              <PlanCard
                name="Pro"
                price={price}
                cadence="per month"
                current={isPaid}
                summary="A monthly subscription. Same features as Free in this version."
                points={[
                  'Everything in Free',
                  'Cancel any time on this page, in one step',
                  'Your results and history stay if you cancel',
                ]}
                action={
                  isPaid ? (
                    <Button variant="outline" className="w-full" onClick={() => setDialog('cancel')}>
                      Cancel Pro
                    </Button>
                  ) : (
                    <Button variant="outline" className="w-full" onClick={() => setDialog('upgrade')}>
                      Upgrade to Pro · {price}/mo
                    </Button>
                  )
                }
              />
              <PlanCard
                name="Concierge"
                price={concierge}
                cadence="one-time add-on"
                current={status.conciergePurchased}
                currentLabel="Added"
                summary="Records that you want a specialist to handle your removal requests."
                points={[
                  'Works with Free or Pro',
                  'Shown on your account once added',
                  'No specialist workflow is connected in this version, so the app works the same',
                ]}
                action={
                  status.conciergePurchased ? (
                    <p className="text-center text-13 text-muted-foreground">On your account</p>
                  ) : (
                    <Button variant="outline" className="w-full" onClick={() => setDialog('concierge')}>
                      Add Concierge · {concierge}
                    </Button>
                  )
                }
              />
            </div>
          </section>
          ) : (
            <section aria-labelledby="plans-title" className="space-y-3">
              <div>
                <h2 id="plans-title" className="text-sm font-semibold text-foreground">
                  Plans
                </h2>
                <p className="mt-0.5 text-13 text-muted-foreground">
                  Paid plans are not available yet. Everything TwinID does today is on Free, and nothing here asks for a
                  payment.
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <PlanCard
                  name="Free"
                  price="$0"
                  cadence="forever"
                  current={!isPaid}
                  summary="Every feature TwinID has today."
                  points={included}
                  action={
                    isPaid ? (
                      <Button variant="ghost" className="w-full" onClick={() => setDialog('cancel')}>
                        Switch to Free
                      </Button>
                    ) : (
                      <p className="text-center text-13 text-muted-foreground">You are on this plan</p>
                    )
                  }
                />
                <ComingSoon title="Pro" headingLevel={3} includes={PRO_PLANNED}>
                  A monthly plan. We will show the price here before it is offered; nothing you use today moves off Free.
                </ComingSoon>
                <ComingSoon title="Concierge" headingLevel={3} includes={CONCIERGE_PLANNED}>
                  An optional add-on for people who want help working their removal requests.
                </ComingSoon>
              </div>
            </section>
          )}

          {isPaid && (
            <section aria-label="Payment details" className="rounded-lg border border-border bg-surface-1 px-4 py-3.5">
              <h2 className="text-sm font-semibold text-foreground">Payment method and invoices</h2>
              <p className="mt-0.5 text-13 text-muted-foreground">
                {simulated
                  ? 'Payments are simulated here, so there is no card, renewal date or invoice to show.'
                  : 'Your card, renewal date and invoices are in billing management.'}
              </p>
            </section>
          )}
        </>
      ) : null}

      {status && (
        <>
          {paidPlans && (
          <ConfirmDialog
            open={dialog === 'upgrade'}
            onClose={() => setDialog(null)}
            onConfirm={upgrade}
            title="Upgrade to TwinID Pro?"
            item={
              <>
                TwinID Pro · <span className="font-mono">{price}</span> per month
              </>
            }
            consequence={
              simulated
                ? 'Your plan changes to Pro now. Test mode: no card is charged. Pro does not unlock extra features in this version.'
                : `You go to our payment page to start a ${price} monthly subscription. Pro does not unlock extra features in this version.`
            }
            reversibility={{ reversible: true, text: 'Cancel any time on this page in one step. You go back to Free.' }}
            next={simulated ? 'Your plan shows as Pro straight away.' : 'After paying you come back here and your plan shows as Pro.'}
            confirmLabel={simulated ? 'Upgrade to Pro' : 'Continue to payment'}
          />
          )}
          <ConfirmDialog
            open={dialog === 'cancel'}
            onClose={() => setDialog(null)}
            onConfirm={cancelPlan}
            title="Cancel TwinID Pro?"
            item={
              <>
                TwinID Pro · <span className="font-mono">{price}</span> per month
              </>
            }
            consequence="Your plan changes to Free immediately. Your results, removal requests, monitoring and history are kept, and every feature keeps working."
            reversibility={{ reversible: true, text: 'Upgrade again any time from this page.' }}
            next={
              simulated
                ? 'Nothing was being charged in test mode, so there is nothing to refund.'
                : 'The subscription stops and no further monthly charges start.'
            }
            confirmLabel="Cancel Pro"
            cancelLabel="Keep Pro"
          />
          {paidPlans && (
          <ConfirmDialog
            open={dialog === 'concierge'}
            onClose={() => setDialog(null)}
            onConfirm={addConcierge}
            title={`Add Concierge for ${concierge}?`}
            item={
              <>
                Concierge add-on · <span className="font-mono">{concierge}</span> one-time
              </>
            }
            consequence={
              simulated
                ? 'Concierge is added to your account now. Test mode: no card is charged. No specialist workflow is connected in this version.'
                : `You are charged ${concierge} once and Concierge is added to your account. No specialist workflow is connected in this version.`
            }
            reversibility={{ reversible: false, text: 'There is no way to remove Concierge from this page once it is added.' }}
            next="Your account shows Concierge as added. Nothing else in the app changes."
            confirmLabel={simulated ? 'Add Concierge' : `Pay ${concierge}`}
          />
          )}
        </>
      )}
    </div>
  );
}
