import * as React from 'react';
import Link from 'next/link';
import { Brand } from './brand';
import { PageHeader } from './ui/page-header';
import { StatusPill } from './ui/status-pill';
import { ThemeToggle } from './ui/theme-toggle';
import { cn } from '../lib/utils';
import band from './dark-band.module.css';

/** 1×1 transparent GIF: what the pane's <picture> loads below lg, where the pane is hidden. */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * Two-pane auth layout: the form on the left, a quiet product statement on the
 * right (lg and up), set over the digital-twin artwork on a band that stays dark in
 * both themes. On small screens it is the form alone, and no image is loaded.
 */
export function AuthShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col px-4 py-5 sm:px-8">
        <div className="flex items-center justify-between gap-4">
          <Brand />
          <ThemeToggle />
        </div>

        <main className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[380px]">
            <PageHeader title={title} description={description} />
            <div className="mt-6">{children}</div>
            {footer && <div className="mt-8 border-t border-border pt-5 text-13 text-muted-foreground">{footer}</div>}
          </div>
        </main>

        <p className="text-xs text-subtle-foreground">
          <Link href="/" className="hover:text-foreground">
            ← Back to home
          </Link>
        </p>
      </div>

      <aside
        aria-label="About TwinID"
        className={cn(
          'relative hidden min-w-0 flex-col overflow-hidden px-12 py-12 lg:flex xl:px-16',
          band.darkBand,
        )}
      >
        {/* Decorative: a person and their digital twin, across the top of the pane.
            Only fetched at lg and up (below that the <img> keeps a 1px blank). */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 aspect-[1672/942] max-h-[52%]">
          <picture>
            <source media="(min-width: 1024px)" srcSet="/twin/portrait-3-960.webp 960w, /twin/portrait-3-1672.webp 1672w" sizes="50vw" type="image/webp" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BLANK} alt="" width={1672} height={942} decoding="async" className="h-full w-full object-cover object-[78%_30%]" />
          </picture>
          <div className="absolute inset-0 bg-[linear-gradient(90deg,#000001_0%,rgba(0,0,1,0.6)_30%,rgba(0,0,1,0)_55%)]" />
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,1,0)_50%,rgba(0,0,1,0.85)_80%,#000001_100%)]" />
        </div>

        <p className="label-caps relative">How TwinID reports results</p>

        <div className="relative mt-auto max-w-md">
          <p className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground">
            See what the internet knows about you, and what changed after you asked.
          </p>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            Every removal request carries a status that says exactly what we know. We call something
            gone only after we have checked the page ourselves.
          </p>
          <ul className="mt-8 divide-y divide-border border-y border-border">
            <li className="py-3">
              <StatusPill status="verified_gone" explain />
            </li>
            <li className="py-3">
              <StatusPill status="broker_says_removed" explain />
            </li>
            <li className="flex items-start justify-between gap-4 py-3">
              <StatusPill status="awaiting_response" explain />
              <span className="shrink-0 font-mono text-xs text-subtle-foreground">day 12 of 45</span>
            </li>
          </ul>
        </div>

        <p className="relative mt-10 max-w-md text-13 text-muted-foreground">
          We don&rsquo;t promise to make you vanish from the internet. We promise visibility,
          control, evidence, and verification.
        </p>
      </aside>
    </div>
  );
}

/** Map an ApiError's `details` array into a field→message record. */
export function fieldErrors(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const d of details) {
    if (d && typeof d === 'object' && 'field' in d && 'message' in d) {
      out[String((d as { field: unknown }).field)] = String((d as { message: unknown }).message);
    }
  }
  return out;
}
