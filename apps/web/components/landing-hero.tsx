'use client';

import Link from 'next/link';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { Badge } from './ui/badge';
import { buttonClasses } from './ui/button';
import { liquidButtonClasses } from './ui/liquid-button';
import { AuroraBackground } from './aurora-background';
import { ParticleText } from './particle-text';

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 20 },
  show: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.6, delay: 0.08 * i, ease: [0.22, 1, 0.36, 1] },
  }),
};

export function LandingHero() {
  const reduce = useReducedMotion() ?? false;

  return (
    <section className="relative isolate overflow-hidden border-b border-border bg-background">
      <AuroraBackground />

      <div className="mx-auto max-w-5xl px-6 pb-0 pt-16 text-center md:pt-24">
        <div className="mb-5 flex justify-center">
          <ParticleText text="TwinID" className="h-12 w-44 sm:h-14 sm:w-52" />
        </div>

        <motion.div custom={0} variants={fadeUp} initial="hidden" animate="show" className="flex justify-center">
          <Badge tone="primary" glyph={false} className="border border-primary/20 px-2.5 py-1 backdrop-blur-sm">
            <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-primary align-middle" />
            Digital presence control center
          </Badge>
        </motion.div>

        <motion.h1
          custom={1}
          variants={fadeUp}
          initial="hidden"
          animate="show"
          className="mx-auto mt-6 max-w-4xl text-balance text-5xl font-bold leading-[1.03] tracking-tight sm:text-6xl lg:text-[4.75rem]"
        >
          <span className="bg-gradient-to-br from-foreground via-foreground to-foreground/55 bg-clip-text text-transparent">
            Your information is already out there.
          </span>{' '}
          <span className="relative inline-block text-primary">
            Take back control.
            {/* Soft teal underglow beneath the accent line */}
            <span
              aria-hidden
              className="absolute inset-x-0 -bottom-1 -z-10 h-3 rounded-full bg-primary/20 blur-md"
            />
          </span>
        </motion.h1>

        <motion.p
          custom={2}
          variants={fadeUp}
          initial="hidden"
          animate="show"
          className="mx-auto mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-muted-foreground"
        >
          See exactly where you show up online — old addresses, phone numbers, breached logins, broker
          listings — what actually matters, and how to get it removed with proof at every step.
        </motion.p>

        <motion.div
          custom={3}
          variants={fadeUp}
          initial="hidden"
          animate="show"
          className="mt-8 flex flex-wrap items-center justify-center gap-3"
        >
          <Link href="/register" className={liquidButtonClasses('lg')}>
            {/* Diagonal specular sweep on hover (matches LiquidButton's sheen) */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 -left-3/4 -z-[1] w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/40 to-transparent opacity-0 blur-[2px] motion-safe:transition-[left,opacity] motion-safe:duration-[700ms] motion-safe:ease-out motion-safe:group-hover/liquid:left-[120%] motion-safe:group-hover/liquid:opacity-100"
            />
            Start your scan →
          </Link>
          <Link href="/login" className={buttonClasses('outline', 'lg')}>
            Explore the live demo
          </Link>
        </motion.div>

        <motion.p custom={4} variants={fadeUp} initial="hidden" animate="show" className="mt-4 text-sm text-muted-foreground">
          No credit card to look · Consent-gated · We never sell your data
        </motion.p>
      </div>

      {/* Product screenshot — a browser-framed reveal that tilts in 3D then eases flat,
          with a soft teal glow behind it and a gradient reflection fading at the bottom. */}
      <div className="mx-auto mt-16 max-w-6xl px-6 [perspective:1800px]">
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 60, rotateX: 18, scale: 0.96 }}
          animate={reduce ? undefined : { opacity: 1, y: 0, rotateX: 0, scale: 1 }}
          transition={{ duration: 1, delay: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="relative mx-auto min-w-0 [transform-style:preserve-3d]"
        >
          {/* Soft teal glow behind the frame */}
          <div aria-hidden className="absolute inset-x-8 -top-10 bottom-6 -z-10 rounded-[2.5rem] bg-primary/15 blur-3xl" />

          {/* Browser chrome */}
          <div className="overflow-hidden rounded-t-xl border border-border bg-card shadow-[0_30px_80px_-32px_hsl(var(--primary)/0.4),0_18px_50px_-24px_hsl(240_7%_9%/0.25)]">
            <div className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-destructive/50" />
              <span className="h-2.5 w-2.5 rounded-full bg-warning/60" />
              <span className="h-2.5 w-2.5 rounded-full bg-success/50" />
              <span className="ml-3 inline-flex items-center gap-1.5 rounded-md bg-background/70 px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-border">
                {/* Inline lock glyph — privacy cue, no icon dep */}
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  className="h-3 w-3 text-primary"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="4" y="10" width="16" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                </svg>
                app.twinid.com/app
              </span>
            </div>

            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/shot-dashboard.png"
                alt="TwinID dashboard showing exposure score, findings, and removal progress"
                className="block w-full"
              />
              {/* Gradient reflection / fade at the bottom so the product melts into the page */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background via-background/50 to-transparent"
              />
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
