import * as React from 'react';
import { cn } from '../../lib/utils';

/** A single shimmer placeholder block. Decorative — hidden from assistive tech. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-muted', className)} />;
}

type Variant = 'list' | 'cards' | 'stats' | 'table';

function CardBlock() {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-6 shadow-md">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-6 w-20 rounded-full" />
      </div>
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}

function bodyFor(variant: Variant, rows: number) {
  switch (variant) {
    case 'cards':
      return (
        <div className="space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <CardBlock key={i} />
          ))}
        </div>
      );
    case 'stats':
      return (
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-border bg-card p-6 shadow-md">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-16" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
      );
    case 'table':
      return (
        <div className="space-y-2">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 py-2">
              <Skeleton className="h-4 w-1/4" />
              <Skeleton className="h-4 w-1/5" />
              <Skeleton className="h-4 w-1/6" />
              <Skeleton className="ml-auto h-4 w-16" />
            </div>
          ))}
        </div>
      );
    default:
      return (
        <div className="space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 py-1">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
              <Skeleton className="h-6 w-16 rounded-full" />
            </div>
          ))}
        </div>
      );
  }
}

/**
 * Standard loading treatment, shaped to the content it replaces so there's no
 * layout jump when data arrives. Announced politely to screen readers (WCAG 4.1.3).
 * `variant`: list (rows), cards (stacked cards), stats (tile grid), table (rows).
 */
export function LoadingRows({
  variant = 'list',
  rows = 3,
  className,
}: {
  variant?: Variant;
  rows?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">Loading…</span>
      {bodyFor(variant, rows)}
    </div>
  );
}
