'use client';

import * as React from 'react';
import Link from 'next/link';
import { buttonClasses } from '../../components/ui/button';
import { SoonBadge } from '../../components/coming-soon';
import { useFeatures } from '../../lib/features';
import { cn } from '../../lib/utils';

/*
 * Landing pricing + "Coming soon" list. The landing page is statically rendered, so these
 * read GET /features on the client. The server (and any visitor before /features answers,
 * or if it fails) gets the conservative state: paid tiers marked "Coming soon", no prices,
 * no price-led call to action. Prices appear only when this deployment really offers paid
 * plans — today that is the non-production test-mode demo, labelled as such.
 *
 * Test-mode prices: apps/api/src/modules/billing/stripe-gateway.ts (PRICE_MONTHLY,
 * CONCIERGE_PRICE). Shown only when /features says paid plans are available.
 */
const TEST_PRICE_MONTHLY = '14.99';
const TEST_CONCIERGE_PRICE = '199';

const FREE_FEATURES = [
  'Scans of the sources you allow, with a confidence score per result',
  'Removal requests you approve, with deadlines and re-checks',
  'Weekly monitoring, alerts and reports',
];
const PRO_PLANNED = ['Everything in Free', 'Cancel any time from Billing, in one step', 'Your results and history stay if you cancel'];
const CONCIERGE_PLANNED = ['A specialist works your removal requests for you', 'You still approve every request before it is sent'];

function Check({ className }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden className={cn('mt-0.5 shrink-0', className)}>
      <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface Plan {
  name: string;
  /** null = no price shown (not offered yet). */
  price: string | null;
  cadence?: string;
  blurb: string;
  features: string[];
  soon?: boolean;
  tag?: string;
  cta?: { label: string; href: string };
}

export function PricingPlans() {
  const { features } = useFeatures();
  const { paidPlans, testMode } = features.billing;

  const plans: Plan[] = paidPlans
    ? [
        {
          name: 'Free',
          price: '$0',
          blurb: 'Everything TwinID does today.',
          features: FREE_FEATURES,
          cta: { label: 'Create a free account', href: '/register' },
        },
        {
          name: 'Pro',
          price: `$${TEST_PRICE_MONTHLY}`,
          cadence: '/month',
          blurb: 'A monthly plan. Same features as Free in this version.',
          features: PRO_PLANNED,
          cta: { label: 'Start free, upgrade later', href: '/register' },
        },
        {
          name: 'Concierge',
          price: `$${TEST_CONCIERGE_PRICE}`,
          cadence: 'one-time add-on',
          tag: 'Add-on',
          blurb: 'Help working your removal requests.',
          features: CONCIERGE_PLANNED,
          cta: { label: 'See it in the demo', href: '/login' },
        },
      ]
    : [
        {
          name: 'Free',
          price: '$0',
          blurb: 'Everything TwinID does today.',
          features: FREE_FEATURES,
          cta: { label: 'Create a free account', href: '/register' },
        },
        {
          name: 'Pro',
          price: null,
          soon: true,
          blurb: 'A monthly plan. We will publish the price before it is offered.',
          features: PRO_PLANNED,
        },
        {
          name: 'Concierge',
          price: null,
          soon: true,
          tag: 'Add-on',
          blurb: 'Optional help working your removal requests.',
          features: CONCIERGE_PLANNED,
        },
      ];

  return (
    <>
      <div className="max-w-2xl">
        <p className="label-caps">Pricing</p>
        <h2
          id="pricing-title"
          className="mt-3 text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground md:text-[36px] md:leading-[42px]"
        >
          Everything TwinID does today is free.
        </h2>
        <p className="mt-4 text-base leading-7 text-muted-foreground">
          {paidPlans
            ? 'Paid plans can be cancelled from Billing at any time, as easily as you signed up.'
            : 'Paid plans are coming soon. Nothing on this page asks for a payment.'}
        </p>
        {paidPlans && testMode && (
          <p className="mt-3 inline-flex items-center gap-2 rounded-md border border-border px-2.5 py-1 text-13 text-muted-foreground">
            <span aria-hidden className="font-mono text-xs">i</span>
            Test-mode demo: prices are examples and no card is charged.
          </p>
        )}
      </div>
      <div className="mt-12 grid gap-4 lg:grid-cols-3">
        {plans.map((plan) => (
          <div
            key={plan.name}
            className={cn(
              'flex min-w-0 flex-col rounded-xl border p-6',
              plan.name === 'Free' ? 'border-control bg-surface-2' : 'border-border bg-surface-1',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">{plan.name}</h3>
              <div className="flex items-center gap-2">
                {plan.tag && <span className="text-xs text-subtle-foreground">{plan.tag}</span>}
                {plan.soon && <SoonBadge />}
              </div>
            </div>
            {plan.price ? (
              <p className="mt-4 flex items-baseline gap-1.5">
                <span className="font-mono text-[28px] font-medium leading-[34px] tracking-tight text-foreground">{plan.price}</span>
                {plan.cadence && <span className="text-13 text-muted-foreground">{plan.cadence}</span>}
              </p>
            ) : (
              <p className="mt-4 text-[20px] font-medium leading-[34px] text-muted-foreground">Not offered yet</p>
            )}
            <p className="mt-2 text-sm text-muted-foreground">{plan.blurb}</p>
            {plan.soon && <p className="mt-6 text-xs font-medium text-subtle-foreground">What it will include</p>}
            <ul className={cn('space-y-2.5 border-t border-border pt-5', plan.soon ? 'mt-2' : 'mt-6')}>
              {plan.features.map((f) => (
                <li key={f} className={cn('flex items-start gap-2.5 text-sm', plan.soon ? 'text-muted-foreground' : 'text-foreground')}>
                  <Check className="text-muted-foreground" />
                  {f}
                </li>
              ))}
            </ul>
            {plan.cta && (
              <div className="mt-auto pt-7">
                <Link href={plan.cta.href} className={buttonClasses('outline', 'lg', 'w-full')}>
                  {plan.cta.label}
                </Link>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

/** One line each, no dates, no sign-up capture. Items drop out once /features says they are live. */
export function ComingSoonList() {
  const { features } = useFeatures();
  const items: Array<{ title: string; body: string }> = [];
  if (!features.billing.paidPlans) {
    items.push({ title: 'Paid plans', body: 'Pro and the Concierge add-on. Until then, everything TwinID does is free.' });
  }
  if (!features.agentSubmission) {
    items.push({
      title: 'Sending requests on your behalf',
      body: 'For now, you send each request yourself; we prepare it and track the reply.',
    });
  }
  if (!features.ssnMatching) {
    items.push({
      title: 'Social Security number exposure matching',
      body: 'Checking whether your number appears in breach data, without TwinID storing it.',
    });
  }
  if (!features.regions.some((r) => r !== 'US')) {
    items.push({ title: 'Support outside the US', body: 'This release is for US residents only.' });
  }
  if (items.length === 0) return null;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {items.map((it) => (
        <li key={it.title} className="flex flex-col gap-1 py-4 sm:flex-row sm:items-start sm:gap-4">
          <div className="flex shrink-0 items-center gap-2 sm:w-[22rem]">
            <SoonBadge />
            <p className="text-sm font-medium text-foreground">{it.title}</p>
          </div>
          <p className="min-w-0 text-sm text-muted-foreground">{it.body}</p>
        </li>
      ))}
    </ul>
  );
}
