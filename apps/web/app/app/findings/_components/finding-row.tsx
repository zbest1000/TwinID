'use client';

import * as React from 'react';
import { SeverityBadge } from '../../../../components/ui';
import type { FindingListItem } from '../../../../lib/api';
import { confidenceWord, severityForFinding } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import { age, sourceLine } from './format';
import { FindingStatusMark, OwnershipMark } from './finding-status';

/**
 * One dense triage row: risk (glyph + word) · title · source + age · match %.
 * The whole row is one button that opens the detail drawer. Roving tabindex: only
 * the active row is in the Tab order; J/K and arrow keys move between rows.
 */
export const FindingRow = React.memo(function FindingRow({
  item,
  active,
  open,
  onOpen,
  onFocusRow,
}: {
  item: FindingListItem;
  /** The row that holds the roving tab stop. */
  active: boolean;
  /** Its detail is showing in the drawer. */
  open: boolean;
  onOpen: (id: string) => void;
  onFocusRow: (id: string) => void;
}) {
  const level = severityForFinding(item);
  const pct = Math.max(0, Math.min(100, Math.round(item.confidenceScore)));
  const word = item.confidenceLabel || confidenceWord(pct);
  const reappeared = item.findingStatus === 'reappeared';
  return (
    <li className="relative">
      <button
        type="button"
        data-finding-id={item.id}
        tabIndex={active ? 0 : -1}
        aria-haspopup="dialog"
        aria-current={open ? 'true' : undefined}
        onClick={() => onOpen(item.id)}
        onFocus={() => onFocusRow(item.id)}
        className={cn(
          'group grid w-full grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-left',
          'sm:grid-cols-[84px_minmax(0,1fr)_auto] sm:gap-x-4',
          'transition-colors duration-150 ease-out hover:bg-surface-2',
          'focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          'max-sm:min-h-[64px]',
          open && 'bg-surface-2',
        )}
      >
        {open && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-primary" />}
        <span className="self-start pt-0.5 sm:self-center sm:pt-0">
          <SeverityBadge level={level} />
        </span>
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">{item.title ?? 'Public mention'}</span>
            {reappeared && (
              <span className="shrink-0">
                <FindingStatusMark status="reappeared" />
              </span>
            )}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-subtle-foreground">
            <span className="truncate">
              {sourceLine(item.sourceType, item.sourceName)} ·{' '}
              <time dateTime={item.discoveredAt} className="whitespace-nowrap">
                {age(item.discoveredAt)} ago
              </time>
            </span>
            {!reappeared && item.findingStatus !== 'new' && (
              <span className="hidden shrink-0 md:inline-flex">
                <FindingStatusMark status={item.findingStatus} />
              </span>
            )}
            <span className="hidden shrink-0 md:inline-flex">
              <OwnershipMark ownership={item.ownershipStatus} />
            </span>
          </span>
          {/* Phones: confidence sits under the source line. */}
          <span className="mt-1 block font-mono text-xs text-muted-foreground sm:hidden">
            <span className="font-medium text-foreground">{pct}%</span> match
            <span className="font-sans text-subtle-foreground"> · {word}</span>
          </span>
        </span>
        <span className="hidden text-right sm:block">
          <span className="block whitespace-nowrap font-mono text-xs text-muted-foreground tabular-nums">
            <span className="font-medium text-foreground">{pct}%</span> match
          </span>
          <span className="block whitespace-nowrap text-xs text-subtle-foreground">{word}</span>
        </span>
      </button>
    </li>
  );
});

export function FindingRowSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading findings…</span>
      <ul aria-hidden className="divide-y divide-border">
        {Array.from({ length: rows }).map((_, i) => (
          <li
            key={i}
            className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-3 sm:grid-cols-[84px_minmax(0,1fr)_auto] sm:gap-x-4"
          >
            <span className="h-3.5 w-14 rounded bg-surface-2" />
            <span className="space-y-2">
              <span className="block h-3.5 rounded bg-surface-2" style={{ width: `${48 + ((i * 17) % 36)}%` }} />
              <span className="block h-3 w-1/3 rounded bg-surface-2" />
            </span>
            <span className="hidden space-y-2 sm:block">
              <span className="ml-auto block h-3 w-16 rounded bg-surface-2" />
              <span className="ml-auto block h-3 w-24 rounded bg-surface-2" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
