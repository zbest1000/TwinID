import * as React from 'react';
import Link from 'next/link';
import { Brand } from './brand';
import { PageHeader } from './ui/page-header';
import { StatusPill } from './ui/status-pill';
import { ThemeToggle } from './ui/theme-toggle';

/**
 * Two-pane auth layout: the form on the left, a quiet product statement on the
 * right (lg and up). On small screens it is the form alone.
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
        className="hidden min-w-0 flex-col justify-between border-l border-border bg-surface-1 px-12 py-12 lg:flex xl:px-16"
      >
        <p className="label-caps">How TwinID reports results</p>

        <div className="max-w-md">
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

        <p className="max-w-md text-13 text-muted-foreground">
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
