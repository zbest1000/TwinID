import Link from 'next/link';
import { Brand } from '../components/brand';
import { buttonClasses } from '../components/ui/button';
import { SiteHeader } from '../components/site-header';
import { DigitalTwinHero } from '../components/digital-twin-hero';
import { OrbitalTimeline } from '../components/orbital-timeline';
import { VisitPing } from '../components/visit-ping';

const story = [
  {
    n: '01',
    title: 'Discover',
    body: 'Connect a few details about yourself. TwinID finds where you actually show up — search results, forums, breach records, and people-search sites.',
  },
  {
    n: '02',
    title: 'Decide',
    body: 'Each finding comes with a confidence score (is this really you?) and a risk score (does it matter?) — in plain English, so you know what to tackle first.',
  },
  {
    n: '03',
    title: 'Act & verify',
    body: 'Follow guided removal steps, keep before/after evidence, and get a real verification result on whether the listing actually came down.',
  },
  {
    n: '04',
    title: 'Monitor',
    body: 'A weekly re-scan watches for new exposure and anything that reappears, and tells you exactly what changed.',
  },
];

const stats: [string, string][] = [
  ['35+', 'Data brokers & people-search sites monitored'],
  ['Weekly', 'Automatic re-scans for new & reappearing exposure'],
  ['Every step', 'Hashed before/after evidence + real verification'],
];

const promises: [string, string][] = [
  ['Consent-gated', 'Every scan category is opt-in and revocable. Off by default.'],
  ['Evidence you keep', 'Before/after screenshots, hashed and timestamped.'],
  ['Tamper-evident log', 'Every sensitive action is recorded in an append-only audit trail.'],
];

const features = [
  'Plain-English confidence & risk on every match',
  '“Not mine” teaches the matcher to hide similar listings',
  'Guided removal with real verification — not just “submitted”',
];

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <VisitPing />
      <SiteHeader />

      <main className="flex-1">
        <DigitalTwinHero />

        {/* Stats strip */}
        <section className="border-b border-border bg-card">
          <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 sm:grid-cols-3">
            {stats.map(([n, label]) => (
              <div key={label} className="text-center">
                <p className="text-3xl font-bold tracking-tight text-primary md:text-4xl">{n}</p>
                <p className="mx-auto mt-2 max-w-[15rem] text-sm text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works — full-bleed muted band + orbital timeline */}
        <section className="border-b border-border bg-muted/40">
          <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-sm font-semibold uppercase tracking-wide text-primary">How it works</p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-5xl">
                From &ldquo;what&rsquo;s out there?&rdquo; to handled.
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                A guided journey, not a dashboard you have to decode.
              </p>
            </div>
            <div className="mt-14">
              <OrbitalTimeline items={story} />
            </div>
          </div>
        </section>

        {/* Feature showcase — findings screenshot */}
        <section className="border-b border-border bg-background">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 md:py-24 lg:grid-cols-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold uppercase tracking-wide text-primary">Clarity, not noise</p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">
                See exactly where you appear — and what matters.
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                Every finding gets a confidence score and a risk score in plain English. Confirm
                what&rsquo;s yours, and TwinID learns to hide the rest.
              </p>
              <ul className="mt-7 space-y-3.5">
                {features.map((f) => (
                  <li key={f} className="flex items-start gap-3 text-base">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    </span>
                    <span className="text-muted-foreground">{f}</span>
                  </li>
                ))}
              </ul>
              <Link href="/login" className={buttonClasses('primary', 'lg', 'mt-8')}>
                Explore the live demo →
              </Link>
            </div>

            <div className="relative min-w-0">
              <div aria-hidden className="absolute -inset-5 -z-10 rounded-3xl bg-primary/10 blur-3xl" />
              <div className="overflow-hidden rounded-xl border border-border shadow-xl">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/shot-findings.png"
                  alt="TwinID findings list with confidence and risk scores"
                  className="block w-full"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Promise / trust */}
        <section className="border-b border-border bg-muted/40">
          <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
                We don&rsquo;t promise to wipe you from the internet.
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                Anyone who does is selling you a fantasy. TwinID promises something you can actually
                rely on — visibility, control, evidence, and verification — and never acts on your
                behalf without your explicit say-so.
              </p>
            </div>
            <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-3">
              {promises.map(([t, b]) => (
                <div key={t} className="rounded-xl border border-border bg-card p-5">
                  <p className="font-semibold">{t}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{b}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Closing CTA — dark band */}
        <section className="relative isolate overflow-hidden bg-secondary text-secondary-foreground">
          <div aria-hidden className="absolute left-1/2 top-0 -z-10 h-72 w-[42rem] max-w-full -translate-x-1/2 rounded-full bg-primary/30 blur-3xl" />
          <div className="mx-auto max-w-3xl px-6 py-24 text-center md:py-28">
            <h2 className="text-4xl font-bold tracking-tight md:text-5xl">
              Your information is already out there.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white/70">
              Find out exactly what — and take back control. Free to look, no card required.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/register" className={buttonClasses('primary', 'lg')}>
                Start your scan →
              </Link>
              <Link
                href="/login"
                className="inline-flex h-11 items-center rounded-md border border-white/25 px-6 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                Explore the demo
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-6 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <Brand className="text-sm" />
          <span>US-only MVP · Cancel anytime, as easily as you signed up.</span>
        </div>
      </footer>
    </div>
  );
}
