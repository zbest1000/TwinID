import * as React from 'react';
import Link from 'next/link';
import { cn } from '../../../../lib/utils';

/**
 * One column of the "what changed" narrative: a heading with a count, one plain
 * sentence, then up to a handful of rows and a link to the full list.
 */
export function ChangeList({
  title,
  count,
  sentence,
  glyph,
  children,
  more,
  className,
}: {
  title: string;
  count: number | null;
  sentence: React.ReactNode;
  glyph: React.ReactNode;
  children?: React.ReactNode;
  more?: { href: string; label: string };
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn('flex min-w-0 flex-col rounded-lg border border-border bg-surface-1 print:break-inside-avoid', className)}
    >
      <div className="px-4 pb-3 pt-3.5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {glyph}
          {title}
          <span className="font-mono text-xs font-normal tabular-nums text-subtle-foreground">{count ?? '—'}</span>
        </h3>
        <p className="mt-1 text-13 text-muted-foreground">{sentence}</p>
      </div>
      {children && <ul className="divide-y divide-border border-t border-border">{children}</ul>}
      {more && (
        <div className="mt-auto border-t border-border px-4 py-2.5 print:hidden">
          <Link
            href={more.href}
            className="text-13 font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
          >
            {more.label}
          </Link>
        </div>
      )}
    </section>
  );
}

export function ChangeRow({
  title,
  href,
  meta,
  aside,
}: {
  title: string;
  href?: string;
  meta?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="block truncate text-13 font-medium text-foreground hover:underline">
            {title}
          </Link>
        ) : (
          <p className="truncate text-13 font-medium text-foreground">{title}</p>
        )}
        {meta && <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>}
      </div>
      {aside && <div className="shrink-0 pt-0.5">{aside}</div>}
    </li>
  );
}

export const Glyphs = {
  fixed: (
    <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden className="text-resolved">
      <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  progress: (
    <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden className="text-muted-foreground">
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  added: (
    <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden className="text-muted-foreground">
      <path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  ),
};
