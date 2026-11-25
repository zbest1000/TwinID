import * as React from 'react';
import Link from 'next/link';
import { Brand } from '../components/brand';
import { buttonClasses } from '../components/ui/button';
import { StatusPill } from '../components/ui/status-pill';
import { ThemeToggle } from '../components/ui/theme-toggle';
import { SiteHeader } from '../components/site-header';
import { VisitPing } from '../components/visit-ping';
import { FootprintHero } from './_components/footprint-hero';
import { TwinHero } from './_components/twin-hero';
import band from '../components/dark-band.module.css';
import styles from './_components/landing.module.css';
import { EvidenceIllustration } from './_components/evidence-illustration';
import { cn } from '../lib/utils';

/*
 * Facts below are read from the product, not marketing numbers:
 * - 35 brokers: the curated registry in packages/db/src/seed/brokers.ts.
 * - Prices: apps/api/src/modules/billing/stripe-gateway.ts (PRICE_MONTHLY, CONCIERGE_PRICE),
 *   features: the Free/Pro matrix on app/app/billing/page.tsx.
 * - Weekly monitoring: monitoring.repo.ts ('weekly_rescan'); audit chain: shared/audit.
 */
const PRICE_MONTHLY = '14.99';
const CONCIERGE_PRICE = '199';

const FACTS: Array<{ value: string; label: string }> = [
  { value: '35', label: 'data brokers in our registry, each with its own opt-out path' },
  { value: '45 days', label: 'the response deadline we track on every request you send' },
  { value: 'Weekly', label: 're-scans for new results, plus re-checks of past removals' },
  { value: 'SHA-256', label: 'hash on every before and after capture we keep for you' },
];

/* ── Small building blocks ─────────────────────────────────────────────────── */

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="label-caps">{children}</p>;
}

function SectionHeading({
  eyebrow,
  title,
  lead,
  className,
  id,
}: {
  eyebrow: string;
  title: React.ReactNode;
  lead?: React.ReactNode;
  className?: string;
  id: string;
}) {
  return (
    <div className={cn('max-w-2xl', className)}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 id={id} className="mt-3 text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground md:text-[36px] md:leading-[42px]">
        {title}
      </h2>
      {lead && <p className="mt-4 text-base leading-7 text-muted-foreground">{lead}</p>}
    </div>
  );
}

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex h-9 w-9 items-center justify-center rounded-md border border-border bg-surface-2 text-foreground">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </span>
  );
}

/* ── How it works ─────────────────────────────────────────────────────────── */

function StepFind() {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">People-search sites</span>
        <span className="font-mono text-subtle-foreground">23 of 35</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full w-[66%] rounded-full bg-control" />
      </div>
      <p className="text-xs text-subtle-foreground">Search · breaches · forums · brokers</p>
    </div>
  );
}

function StepDecide() {
  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">Very likely you</span>
        <span className="font-mono text-subtle-foreground">3 of 4 details</span>
      </div>
      <div className="flex gap-1.5" aria-hidden>
        <span className="rounded-md border border-control px-2 py-0.5 text-xs text-foreground">This is me</span>
        <span className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground">Not me</span>
        <span className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground">Unsure</span>
      </div>
    </div>
  );
}

function StepRequest() {
  return (
    <div className="space-y-1.5 text-xs">
      <p className="text-muted-foreground">This request shares only</p>
      <div className="flex flex-wrap gap-1.5">
        {['Your name', 'Listing URL'].map((t) => (
          <span key={t} className="rounded-sm bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            {t}
          </span>
        ))}
      </div>
      <p className="text-subtle-foreground">Sent after you approve it</p>
    </div>
  );
}

function StepVerify() {
  return (
    <div className="space-y-1.5">
      <StatusPill status="verified_gone" />
      <p className="font-mono text-[11px] leading-4 text-subtle-foreground">
        re-checked 21 Nov · sha256 03de…7c10
      </p>
    </div>
  );
}

const STEPS: Array<{ n: string; title: string; body: string; demo: React.ReactNode }> = [
  {
    n: '01',
    title: 'Find',
    body: 'You give us a few details and choose which kinds of search to allow. We check search results, people-search sites, breach records and public forums for them, plus county property records for a home you add, state registrations for a business you run, and breaches that included a government ID number (we never ask for it). Public records usually stay public, so we show what they expose and which copies can be removed.',
    demo: <StepFind />,
  },
  {
    n: '02',
    title: 'Decide what is you',
    body: 'Every result says how sure we are that it is you, and why. You confirm it, reject it, or mark it unsure. Nothing happens to a result you have not confirmed.',
    demo: <StepDecide />,
  },
  {
    n: '03',
    title: 'Request removal',
    body: 'For results you confirm, we prepare the request the site requires, sharing the least it needs to find the listing. You approve it before it goes.',
    demo: <StepRequest />,
  },
  {
    n: '04',
    title: 'Verify with evidence',
    body: 'We fetch the page again ourselves and compare it with what was there before. You see exactly what changed, with captures you can keep.',
    demo: <StepVerify />,
  },
];

/* ── Proof ────────────────────────────────────────────────────────────────── */

const PROOF_STATES: Array<{ status: 'verified_gone' | 'broker_says_removed' | 'awaiting_response' | 'reappeared'; extra?: string }> = [
  { status: 'verified_gone' },
  { status: 'broker_says_removed' },
  { status: 'awaiting_response', extra: 'day 12 of 45' },
  { status: 'reappeared' },
];

/* ── Different ────────────────────────────────────────────────────────────── */

const DIFFERENT: Array<{ title: string; body: string; icon: React.ReactNode }> = [
  {
    title: 'Confidence you can read',
    body: 'Each result lists which of your details it matches and which it does not, so you never send a request about a stranger who shares your name.',
    icon: (
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="M20 20l-4.2-4.2M8.5 11l1.8 1.8 3.2-3.4" />
      </>
    ),
  },
  {
    title: 'The minimum in every request',
    body: 'A removal request carries only what that site needs to find the listing. We do not attach your full profile or ID unless the site requires it and you agree.',
    icon: (
      <>
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M8 10h8M8 14h4" />
      </>
    ),
  },
  {
    title: 'Consent before each kind of scan',
    body: 'Search engines, forums, blogs, breach records, data brokers, property records and business records are separate switches, off until you turn them on. Turn one off and we stop looking there.',
    icon: (
      <>
        <rect x="3" y="8" width="18" height="8" rx="4" />
        <circle cx="16" cy="12" r="2.2" />
      </>
    ),
  },
  {
    title: 'A tamper-evident audit trail',
    body: 'Every sensitive action is written to an append-only log where each entry is hashed with the one before it, so history cannot be quietly rewritten.',
    icon: (
      <>
        <rect x="3.5" y="4" width="7" height="6" rx="1.5" />
        <rect x="13.5" y="4" width="7" height="6" rx="1.5" />
        <rect x="8.5" y="14" width="7" height="6" rx="1.5" />
        <path d="M7 10v2h10v-2M12 12v2" />
      </>
    ),
  },
  {
    title: 'Monitoring that checks its own work',
    body: 'A weekly re-scan looks for new results, and past removals are re-checked so you hear about anything that comes back. We email you only when something changes.',
    icon: (
      <>
        <path d="M20 12a8 8 0 1 1-2.3-5.7" />
        <path d="M20 4v4h-4" />
        <path d="M12 8v4l2.5 1.5" />
      </>
    ),
  },
];

const WILL_NOT: Array<{ title: string; body: string }> = [
  { title: 'No face recognition', body: 'We never match photos of you, or anyone, across the web.' },
  { title: 'No scraping behind logins', body: 'We only look at pages anyone could open without an account.' },
  { title: 'No looking up other people', body: 'An account covers one person: you. Not a relative, an employee or a stranger.' },
  { title: 'No selling your data', body: 'Not to brokers, advertisers or anyone else. Not anonymised, not aggregated.' },
  { title: 'No guarantee of removal', body: 'Sites decide. We send the request, track it, and show you what actually happened.' },
];

/* ── Pricing ──────────────────────────────────────────────────────────────── */

const PLANS: Array<{ name: string; price: string; cadence: string; blurb: string; features: string[]; cta: { label: string; href: string } }> = [
  {
    name: 'Free',
    price: '$0',
    cadence: '',
    blurb: 'See what is out there and sort what is really you.',
    features: ['One-time exposure scan', 'Identity profile and consent controls'],
    cta: { label: 'Create a free account', href: '/register' },
  },
  {
    name: 'Pro',
    price: `$${PRICE_MONTHLY}`,
    cadence: '/month',
    blurb: 'Act on what you find and keep watching.',
    features: [
      'Everything in Free',
      'Continuous monitoring and re-scans',
      'Guided removal workflows',
      'Priority findings triage',
      'Exportable exposure reports',
    ],
    cta: { label: 'Start free, upgrade later', href: '/register' },
  },
  {
    name: 'Concierge',
    price: `$${CONCIERGE_PRICE}`,
    cadence: 'one-time add-on',
    blurb: 'A specialist works your removal requests for you.',
    features: ['Added from Billing at any time', 'You still approve what is sent'],
    cta: { label: 'See it in the demo', href: '/login' },
  },
];

function Check({ className }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden className={cn('mt-0.5 shrink-0', className)}>
      <path d="M3 8.4l3.2 3.2L13 4.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ── Meet your digital twin ───────────────────────────────────────────────── */

const TWIN_POINTS: Array<{ title: string; body: string }> = [
  {
    title: 'See it',
    body: 'Every piece we find, where it lives, and how sure we are that it is really you.',
  },
  {
    title: 'Correct it',
    body: 'Mark what is not you, so nothing is ever sent about a stranger who shares your name.',
  },
  {
    title: 'Take pieces back',
    body: 'Approve removal requests one by one. We re-check each page and keep the evidence of what changed.',
  },
];

function MeetYourTwin() {
  return (
    <section aria-labelledby="twin-title" className={cn('relative overflow-hidden border-b border-border', band.darkBand)}>
      <div className="mx-auto grid max-w-6xl items-center lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12 lg:px-6">
        {/* Decorative: the twin alone, the same pose rendered entirely as data mesh. */}
        <div aria-hidden="true" className={cn('relative h-[280px] sm:h-[360px] lg:h-[620px]', styles.twinArt)}>
          <picture>
            <source media="(min-width: 1024px)" srcSet="/twin/twin-mesh-tall-1024.webp" type="image/webp" />
            <source media="(min-width: 600px)" srcSet="/twin/twin-mesh-1672.webp" type="image/webp" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/twin/twin-mesh-960.webp"
              alt=""
              width={1672}
              height={942}
              loading="lazy"
              fetchPriority="low"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover object-[72%_35%] lg:object-[50%_30%]"
            />
          </picture>
        </div>
        <div className="relative min-w-0 px-4 pb-16 pt-2 sm:px-6 lg:px-0 lg:py-20">
          <p className="label-caps">Meet your digital twin</p>
          <h2 id="twin-title" className="mt-3 text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground md:text-[36px] md:leading-[42px]">
            The internet has pieced together a version of you.
          </h2>
          <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground">
            Every broker listing, breach record and old profile is one piece. Put together, they form a
            version of you that other people can look up, buy and act on, whether or not it is
            accurate. TwinID shows you that twin, lets you correct what is not really you, and helps
            you take pieces back, with evidence.
          </p>
          <ol className="mt-8 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
            {TWIN_POINTS.map((p, i) => (
              <li key={p.title} className="bg-background p-4">
                <span className="font-mono text-xs text-subtle-foreground">0{i + 1}</span>
                <h3 className="mt-2 text-sm font-semibold text-foreground">{p.title}</h3>
                <p className="mt-1.5 text-13 text-muted-foreground">{p.body}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8">
            <Link href="/register" className={buttonClasses('primary', 'lg', 'px-5')}>
              See your twin
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <VisitPing />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface-2 focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <SiteHeader />

      <main id="main" className="flex-1">
        <TwinHero />

        <MeetYourTwin />

        {/* Facts */}
        <section aria-label="Product facts" className="border-b border-border bg-surface-1">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4">
            {FACTS.map((f, i) => (
              <div
                key={f.value}
                className={cn(
                  'py-7 pr-4 lg:py-8',
                  i % 2 === 1 && 'border-l border-border pl-4 lg:pl-6',
                  i >= 2 && 'border-t border-border lg:border-t-0',
                  i === 2 && 'lg:border-l lg:pl-6',
                )}
              >
                <dt className="sr-only">{f.label}</dt>
                <dd>
                  <span className="block font-mono text-xl font-medium tabular-nums text-foreground">{f.value}</span>
                  <span className="mt-1 block max-w-[15rem] text-13 text-muted-foreground">{f.label}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Product preview */}
        <section aria-labelledby="preview-title" className="border-b border-border">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14 lg:py-20">
            <div className="min-w-0">
              <Eyebrow>Your footprint, mapped</Eyebrow>
              <h2 id="preview-title" className="mt-3 text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground">
                Every place your details show up, traced back to you.
              </h2>
              <p className="mt-4 max-w-md text-base leading-7 text-muted-foreground">
                The map starts with the details you give us and shows where each one appears. Pick a
                place to see the evidence, how sure we are it is you, and what you can do about it.
              </p>
            </div>
            <FootprintHero />
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-16 border-b border-border">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-24">
            <SectionHeading
              id="how-title"
              eyebrow="How it works"
              title="Four steps, in order. You decide at each one."
              lead="TwinID never skips ahead. Nothing is requested about a result until you have said it is yours, and nothing is called done until we have checked."
            />
            <ol className="mt-14 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, i) => (
                <li key={step.n} className="relative flex flex-col bg-background p-5 sm:p-6">
                  <div className="flex items-center gap-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border border-control font-mono text-xs text-foreground">
                      {i + 1}
                    </span>
                    <span aria-hidden className="h-px flex-1 bg-border" />
                  </div>
                  <h3 className="mt-5 text-base font-semibold text-foreground">{step.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.body}</p>
                  <div className="mt-auto pt-6">
                    <div className="rounded-lg border border-border bg-surface-1 p-3" aria-hidden>
                      {step.demo}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Proof, not promises */}
        <section id="proof" aria-labelledby="proof-title" className="scroll-mt-16 border-b border-border bg-surface-1">
          <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 py-20 sm:px-6 md:py-24 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
            <div className="min-w-0">
              <SectionHeading
                id="proof-title"
                eyebrow="Proof, not promises"
                title="We never mark something removed on a broker's word."
                lead="Every request carries a status that says exactly what we know, and no more. A reply from the site is not the same as the page being gone, so we keep them apart."
              />
              <ul className="mt-8 divide-y divide-border border-y border-border">
                {PROOF_STATES.map((p) => (
                  <li key={p.status} className="flex items-start justify-between gap-4 py-3.5">
                    <StatusPill status={p.status} explain />
                    {p.extra && (
                      <span className="shrink-0 pt-px font-mono text-xs text-subtle-foreground">{p.extra}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <EvidenceIllustration className="min-w-0 lg:mt-10" />
          </div>
        </section>

        {/* What makes it different */}
        <section id="principles" aria-labelledby="diff-title" className="scroll-mt-16 border-b border-border">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-24">
            <div className="grid gap-x-10 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
              <SectionHeading
                id="diff-title"
                eyebrow="What makes it different"
                title="Built to be careful with the thing it protects."
                className="lg:pr-6"
              />
              {DIFFERENT.map((d) => (
                <div key={d.title} className="min-w-0">
                  <Icon>{d.icon}</Icon>
                  <h3 className="mt-4 text-base font-semibold text-foreground">{d.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{d.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* What we will not do */}
        <section aria-labelledby="wont-title" className="border-b border-border bg-surface-1">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 md:py-24 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
            <SectionHeading
              id="wont-title"
              eyebrow="Limits"
              title="What we will not do."
              lead="Some lines are easier to state than to sell around. These are ours, and the product is built so it cannot cross them."
            />
            <ul className="divide-y divide-border border-y border-border">
              {WILL_NOT.map((w) => (
                <li key={w.title} className="flex gap-4 py-4">
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="mt-0.5 shrink-0 text-subtle-foreground">
                    <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M3.6 12.4l8.8-8.8" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{w.title}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{w.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-16 border-b border-border">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-24">
            <SectionHeading
              id="pricing-title"
              eyebrow="Pricing"
              title="Looking is free. Acting is a plan."
              lead="Cancel from Billing at any time, as easily as you signed up."
            />
            <div className="mt-12 grid gap-4 lg:grid-cols-3">
              {PLANS.map((plan) => (
                <div
                  key={plan.name}
                  className={cn(
                    'flex min-w-0 flex-col rounded-xl border p-6',
                    plan.name === 'Pro' ? 'border-control bg-surface-2' : 'border-border bg-surface-1',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground">{plan.name}</h3>
                    {plan.name === 'Concierge' && <span className="text-xs text-subtle-foreground">Add-on</span>}
                  </div>
                  <p className="mt-4 flex items-baseline gap-1.5">
                    <span className="font-mono text-[28px] font-medium leading-[34px] tracking-tight text-foreground">
                      {plan.price}
                    </span>
                    {plan.cadence && <span className="text-13 text-muted-foreground">{plan.cadence}</span>}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">{plan.blurb}</p>
                  <ul className="mt-6 space-y-2.5 border-t border-border pt-5">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2.5 text-sm text-foreground">
                        <Check className="text-muted-foreground" />
                        {f}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-7">
                    <Link href={plan.cta.href} className={buttonClasses('outline', 'lg', 'w-full')}>
                      {plan.cta.label}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA: the streams converging, on a band that stays dark in both themes. */}
        <section aria-labelledby="cta-title" className={cn('relative overflow-hidden', band.darkBand)}>
          <picture aria-hidden="true">
            <source media="(max-width: 767px)" srcSet="/twin/streams-converge-960.webp" type="image/webp" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/twin/streams-converge-1672.webp"
              alt=""
              width={1672}
              height={942}
              loading="lazy"
              decoding="async"
              className="absolute inset-x-0 top-0 h-[260px] w-full object-cover object-[78%_center] md:inset-0 md:h-full md:object-center"
            />
          </picture>
          <div aria-hidden="true" className={cn('absolute inset-0', styles.ctaShade)} />
          <div className="relative mx-auto max-w-6xl px-4 pb-20 pt-[200px] sm:px-6 md:py-28">
            <div className="max-w-xl">
              <h2
                id="cta-title"
                className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground md:text-[40px] md:leading-[46px]"
              >
                Start by seeing what is out there.
              </h2>
              <p className="mt-4 text-base leading-7 text-muted-foreground">
                A first scan takes a few minutes. You choose what we search for, and nothing is sent
                anywhere until you approve it.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/register" className={buttonClasses('primary', 'lg', 'px-5')}>
                  Start with a free scan
                </Link>
                <Link href="/login" className={buttonClasses('outline', 'lg', 'px-5')}>
                  Sign in
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface-1">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <Brand />
            <p className="max-w-sm text-13 text-muted-foreground">
              Visibility, control, evidence and verification for your public footprint. Available to
              US residents in this release.
            </p>
          </div>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:gap-12">
            <nav aria-label="Footer">
              <ul className="grid grid-cols-2 gap-x-10 gap-y-2 text-13">
                <li><a href="#how-it-works" className="text-muted-foreground hover:text-foreground">How it works</a></li>
                <li><Link href="/register" className="text-muted-foreground hover:text-foreground">Create account</Link></li>
                <li><a href="#proof" className="text-muted-foreground hover:text-foreground">Proof</a></li>
                <li><Link href="/login" className="text-muted-foreground hover:text-foreground">Sign in</Link></li>
                <li><a href="#principles" className="text-muted-foreground hover:text-foreground">Principles</a></li>
                <li><Link href="/reset-password" className="text-muted-foreground hover:text-foreground">Reset password</Link></li>
                <li><a href="#pricing" className="text-muted-foreground hover:text-foreground">Pricing</a></li>
              </ul>
            </nav>
            <div className="space-y-2">
              <p className="label-caps">Theme</p>
              <ThemeToggle showLabels />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
