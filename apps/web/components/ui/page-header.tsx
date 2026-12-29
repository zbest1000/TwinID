import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * The single page-title pattern. Renders the page's ONE <h1>, an optional
 * one-sentence description, and an actions slot (right on desktop, below on mobile).
 * Every /app page starts with exactly one PageHeader.
 */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: React.ReactNode;
  /** One plain sentence: what this page is for, or the current state. */
  description?: React.ReactNode;
  /** Buttons / filters. At most one primary Button. */
  actions?: React.ReactNode;
  /** Optional small line above the title (e.g. a back link or section name). */
  eyebrow?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0 max-w-2xl">
        {eyebrow && <div className="mb-1 text-13 text-muted-foreground">{eyebrow}</div>}
        <h1 className="text-title font-semibold text-foreground">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
