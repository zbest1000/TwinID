'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Button } from '../../../components/ui/button';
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

// Types defined locally (lib/api.ts is owned by the orchestrator). Mirror the
// billing service responses, which are camelCase end-to-end.
interface BillingStatus {
  planType: 'free' | 'paid';
  conciergePurchased: boolean;
  priceMonthly: string;
  conciergePrice: string;
  simulated: boolean;
}

interface CheckoutResult {
  url: string;
  simulated: boolean;
}

// Free vs Pro matrix — static product positioning, safe to render before load.
const FEATURES: { label: string; free: boolean; pro: boolean }[] = [
  { label: 'One-time exposure scan', free: true, pro: true },
  { label: 'Identity profile & consent controls', free: true, pro: true },
  { label: 'Continuous monitoring & re-scans', free: false, pro: true },
  { label: 'Guided removal workflows', free: false, pro: true },
  { label: 'Priority findings triage', free: false, pro: true },
  { label: 'Exportable exposure reports', free: false, pro: true },
];

export default function BillingPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [checkoutReturn, setCheckoutReturn] = useState(false);

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    try {
      setStatus(await api.get<BillingStatus>('/billing'));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load billing.');
    } finally {
      setLoading(false);
    }
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
  }, [load]);

  // ?success=1 only marks that we returned from checkout. The notice is gated on
  // the freshly-loaded billing status actually being paid (F61) — the URL alone
  // proves nothing.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('success') === '1') {
      setCheckoutReturn(true);
    }
  }, []);

  useEffect(() => {
    if (checkoutReturn && status?.planType === 'paid') {
      setNotice('You are on TwinID Pro. Thanks for upgrading.');
      setCheckoutReturn(false);
    }
  }, [checkoutReturn, status]);

  async function upgrade() {
    setBusy('checkout');
    setError(null);
    try {
      const result = await api.post<CheckoutResult>('/billing/checkout', {});
      if (result.simulated) {
        // Stub mode upgraded the plan server-side; refresh in place.
        await load();
        setNotice('You are on TwinID Pro. Thanks for upgrading.');
      } else {
        window.location.href = result.url;
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start checkout.');
    } finally {
      setBusy(null);
    }
  }

  async function buyConcierge() {
    setBusy('concierge');
    setError(null);
    try {
      setStatus(await api.post<BillingStatus>('/billing/concierge', {}));
      setNotice('Concierge added. A specialist will work your requests for you.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add concierge.');
    } finally {
      setBusy(null);
    }
  }

  async function cancelPlan() {
    setBusy('cancel');
    setError(null);
    try {
      setStatus(await api.post<BillingStatus>('/billing/cancel', {}));
      setConfirmCancel(false);
      setNotice('Your plan was cancelled. You are back on the free plan.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not cancel your plan.');
    } finally {
      setBusy(null);
    }
  }

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Billing and upgrades unlock once your email is confirmed.
      </Alert>
    );
  }

  const isPaid = status?.planType === 'paid';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Billing</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Manage your TwinID plan. Pro unlocks continuous monitoring and guided removal.
            Cancel anytime — no hoops, no phone calls.
          </p>
        </div>
        {status && (
          <Badge tone={isPaid ? 'success' : 'neutral'}>{isPaid ? 'Pro' : 'Free'}</Badge>
        )}
      </div>

      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      {status?.simulated && (
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm">
          <span aria-hidden className="text-muted-foreground">
            ⚙
          </span>
          <span className="text-muted-foreground">
            <span className="font-medium text-foreground">Test mode</span> — payments are
            simulated in this environment. No card is charged.
          </span>
        </div>
      )}

      {loading ? (
        <LoadingRows variant="cards" rows={2} />
      ) : !status ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            We couldn’t load your billing details.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Plan + comparison */}
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="min-w-0 xl:col-span-2">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Plan comparison</CardTitle>
                  <Badge tone="primary" glyph={false}>
                    ${status.priceMonthly}/mo
                  </Badge>
                </div>
                <CardDescription>What you get on Free vs Pro.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 border-t border-border px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <span>Feature</span>
                  <span className="w-12 text-center">Free</span>
                  <span className="w-12 text-center">Pro</span>
                </div>
                <ul className="divide-y divide-border border-t border-border">
                  {FEATURES.map((f) => (
                    <li
                      key={f.label}
                      className="row-hover grid grid-cols-[1fr_auto_auto] items-center gap-x-4 px-4 py-2 hover:bg-muted/60"
                    >
                      <span className="min-w-0 truncate text-sm">{f.label}</span>
                      <Check on={f.free} />
                      <Check on={f.pro} />
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            {/* Current plan + actions */}
            <Card className="min-w-0">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Current plan</CardTitle>
                  <Badge tone={isPaid ? 'success' : 'neutral'}>{isPaid ? 'Pro' : 'Free'}</Badge>
                </div>
                <CardDescription>
                  {isPaid
                    ? `TwinID Pro — $${status.priceMonthly}/month.`
                    : 'You are on the free plan.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {isPaid ? (
                  confirmCancel ? (
                    <div className="space-y-3">
                      <Alert tone="warning" title={`Cancel TwinID Pro ($${status.priceMonthly}/mo)?`}>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                          <li>
                            <span className="font-medium text-foreground">What changes:</span> you go
                            back to the Free plan and lose continuous monitoring, guided removal
                            workflows, priority triage, and exportable reports.
                          </li>
                          <li>
                            <span className="font-medium text-foreground">Reversible?</span> Yes —
                            you can upgrade again anytime. Your findings and history are kept.
                          </li>
                        </ul>
                      </Alert>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="destructive"
                          size="sm"
                          loading={busy === 'cancel'}
                          disabled={busy !== null && busy !== 'cancel'}
                          onClick={cancelPlan}
                        >
                          Yes, cancel my plan
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => setConfirmCancel(false)}
                        >
                          Keep Pro
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={busy !== null}
                      onClick={() => setConfirmCancel(true)}
                    >
                      Cancel plan
                    </Button>
                  )
                ) : (
                  <Button
                    className="w-full"
                    loading={busy === 'checkout'}
                    disabled={busy !== null}
                    onClick={upgrade}
                  >
                    Upgrade to Pro — ${status.priceMonthly}/mo
                  </Button>
                )}

                <div className="border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">Concierge</p>
                    {status.conciergePurchased && <Badge tone="success">Added</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    A specialist files and tracks removal requests for you. One-time, $
                    {status.conciergePrice}.
                  </p>
                  {status.conciergePurchased ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Active — a specialist will reach out about your open requests.
                    </p>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2 w-full"
                      loading={busy === 'concierge'}
                      disabled={busy !== null}
                      onClick={buyConcierge}
                    >
                      Add Concierge — ${status.conciergePrice}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Payment details — only shown once there could be real Stripe data, and
              honestly labeled as unavailable until that data actually exists (F61). */}
          {isPaid && (
            <Card className="min-w-0">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Payment details &amp; invoices</CardTitle>
                  <Badge tone="neutral" glyph={false}>
                    Not available yet
                  </Badge>
                </div>
                <CardDescription>Billing email: {user.email}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {status.simulated
                    ? 'Payments are simulated in this environment, so there is no card on file, renewal date, or invoice history to show.'
                    : 'Your payment method, next renewal date, and invoices will appear here once they sync from Stripe.'}
                </p>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Check({ on }: { on: boolean }) {
  return (
    <span className="flex w-12 justify-center">
      {on ? (
        <span aria-label="Included" className="text-success">
          ✓
        </span>
      ) : (
        <span aria-label="Not included" className="text-muted-foreground/50">
          —
        </span>
      )}
    </span>
  );
}

