import * as React from 'react';
import Link from 'next/link';
import { Brand } from './brand';
import { buttonClasses } from './ui/button';
import { ThemeToggle } from './ui/theme-toggle';
import { cn } from '../lib/utils';

/*
 * Public document pages (/privacy, /terms, /security, 404): a quiet header, one <h1>,
 * a plain-language summary first, then numbered sections. Server components only, so
 * the pages render statically.
 */

const DOC_LINKS: Array<[string, string]> = [
  ['/privacy', 'Privacy Policy'],
  ['/terms', 'Terms of Service'],
  ['/security', 'Security'],
];

export function PublicHeader() {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Brand />
        <div className="flex items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          <Link href="/login" className={buttonClasses('ghost', 'md')}>
            Sign in
          </Link>
          <Link href="/register" className={buttonClasses('outline', 'md')}>
            Create account
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-border bg-surface-1">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-13 text-muted-foreground">TwinID is available to US residents aged 18 and over.</p>
        <nav aria-label="Legal">
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-13">
            <li>
              <Link href="/" className="text-muted-foreground hover:text-foreground">
                Home
              </Link>
            </li>
            {DOC_LINKS.map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="text-muted-foreground hover:text-foreground">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}

export function LegalPage({
  title,
  updated,
  summary,
  children,
}: {
  title: string;
  /** Effective / last-updated line. */
  updated: React.ReactNode;
  /** Plain-language "In short" bullets. */
  summary: React.ReactNode[];
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface-2 focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <PublicHeader />
      <main id="main" className="flex-1">
        <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 md:py-16">
          <h1 className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground md:text-[36px] md:leading-[42px]">
            {title}
          </h1>
          <p className="mt-3 font-mono text-xs text-subtle-foreground">{updated}</p>

          <section aria-labelledby="in-short" className="mt-8 rounded-lg border border-border bg-surface-1 p-5">
            <h2 id="in-short" className="text-sm font-semibold text-foreground">
              In short
            </h2>
            <ul className="mt-3 space-y-2">
              {summary.map((s, i) => (
                <li key={i} className="flex items-start gap-2.5 text-sm leading-6 text-muted-foreground">
                  <span aria-hidden className="mt-[10px] h-1 w-1 shrink-0 rounded-full bg-subtle-foreground" />
                  <span className="min-w-0">{s}</span>
                </li>
              ))}
            </ul>
          </section>

          <div className="mt-10 space-y-10">{children}</div>
        </article>
      </main>
      <PublicFooter />
    </div>
  );
}

/** One numbered section: an <h2> and its body. */
export function LegalSection({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="scroll-mt-6">
      <h2 id={id} className="text-base font-semibold text-foreground">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">{children}</div>
    </section>
  );
}

export function LegalSub({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </div>
  );
}

export function Bullets({ items, className }: { items: React.ReactNode[]; className?: string }) {
  return (
    <ul className={cn('space-y-1.5', className)}>
      {items.map((it, i) => (
        <li key={i} className="flex items-start gap-2.5">
          <span aria-hidden className="mt-[10px] h-1 w-1 shrink-0 rounded-full bg-subtle-foreground" />
          <span className="min-w-0">{it}</span>
        </li>
      ))}
    </ul>
  );
}

/** Inline link styled per DESIGN.md. */
export function DocLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
      {children}
    </Link>
  );
}

/** Strong text inside a doc paragraph. */
export function Em({ children }: { children: React.ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}
