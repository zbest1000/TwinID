'use client';

import * as React from 'react';
import type { LabelQueueItem, LabelValue } from '../../../../lib/api';
import { Card } from '../../../../components/ui/card';
import { ConfidenceMeter } from '../../../../components/ui/confidence-meter';
import { SeverityBadge } from '../../../../components/ui/severity-badge';
import { Kbd } from '../../../../components/ui/kbd';
import { buttonClasses } from '../../../../components/ui/button';
import { severityForRisk } from '../../../../lib/severity';
import { cn, safeHref } from '../../../../lib/utils';

export const LABEL_META: Record<LabelValue, { key: string; title: string; detail: string; glyph: string; glyphClass: string }> = {
  true_positive: { key: '1', title: 'Same person', detail: 'This finding is about the profile owner.', glyph: '✓', glyphClass: 'text-resolved' },
  false_positive: { key: '2', title: 'Different person', detail: 'A namesake or an unrelated record.', glyph: '✕', glyphClass: 'text-critical' },
  ambiguous: { key: '3', title: "Can't tell", detail: 'Not enough evidence either way.', glyph: '?', glyphClass: 'text-muted-foreground' },
};
export const LABEL_ORDER: LabelValue[] = ['true_positive', 'false_positive', 'ambiguous'];

const OWNERSHIP: Record<string, string> = {
  unreviewed: 'Not reviewed yet',
  mine: 'Says it is them',
  not_mine: 'Says it is not them',
  unsure: 'Unsure',
};

function host(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function humanize(s: string): string {
  const t = s.replace(/[_-]+/g, ' ').trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : s;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function EvidenceCard({ item, position, total }: { item: LabelQueueItem; position: number; total: number }) {
  return (
    <Card tone="raised" className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-subtle-foreground">
        <span className="font-mono">
          Finding {position} of {total}
        </span>
        <span>
          Found <span className="font-mono">{dateFmt.format(new Date(item.discoveredAt))}</span>
        </span>
      </div>

      <h2 className="mt-2 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{item.title ?? 'Untitled finding'}</h2>
      <a
        href={safeHref(item.sourceUrl)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-0.5 inline-block max-w-full truncate align-top text-13 text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
        title={item.sourceUrl}
      >
        {host(item.sourceUrl)} <span aria-hidden>↗</span>
        <span className="sr-only"> (opens the source in a new tab)</span>
      </a>
      <p className="mt-0.5 truncate font-mono text-xs text-subtle-foreground" title={item.sourceUrl}>
        {item.sourceUrl}
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-1">
          <p className="label-caps mb-1.5">Engine confidence</p>
          <ConfidenceMeter score={item.confidenceScore} />
        </div>
        <div>
          <p className="label-caps mb-1.5">Risk</p>
          <SeverityBadge level={severityForRisk(item.riskScore)} suffix="risk" />
          <span className="ml-1.5 font-mono text-xs text-subtle-foreground">{item.riskScore}</span>
        </div>
        <div>
          <p className="label-caps mb-1.5">Account owner</p>
          <p className="text-13 text-foreground">{OWNERSHIP[item.ownershipStatus] ?? humanize(item.ownershipStatus)}</p>
        </div>
      </div>

      <div className="mt-4">
        <p className="label-caps mb-1.5">Matched signals</p>
        {item.signals.length === 0 ? (
          <p className="text-13 text-muted-foreground">No matched signals recorded. Judge from the source page.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border bg-surface-1">
            {item.signals.map((s, i) => (
              <li key={`${s.entityType}-${i}`} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 text-13">
                <span className="text-muted-foreground">{humanize(s.entityType)}</span>
                <span className="truncate font-mono text-foreground" title={s.entityValue}>
                  {s.entityValue}
                </span>
                <span className="font-mono text-xs text-subtle-foreground">
                  {Math.round(s.confidence)}%<span className="sr-only"> signal confidence</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-subtle-foreground">The queue has no page text. Open the source to check what it actually says.</p>
      </div>
    </Card>
  );
}

export function LabelButtons({ onLabel, disabled }: { onLabel: (l: LabelValue) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Label this finding" className="grid gap-2 sm:grid-cols-3">
      {LABEL_ORDER.map((l) => {
        const m = LABEL_META[l];
        return (
          <button
            key={l}
            type="button"
            disabled={disabled}
            onClick={() => onLabel(l)}
            aria-keyshortcuts={m.key}
            className={cn(
              buttonClasses('outline', 'lg'),
              'h-auto min-h-[64px] w-full whitespace-normal px-4 py-3',
            )}
          >
            <span className="flex w-full flex-col gap-0.5 text-left">
            <span className="flex w-full items-center gap-2">
              <span aria-hidden className={cn('w-4 text-center text-sm', m.glyphClass)}>
                {m.glyph}
              </span>
              <span className="text-sm font-semibold">{m.title}</span>
              <Kbd className="ml-auto">{m.key}</Kbd>
            </span>
            <span className="pl-6 text-xs font-normal text-muted-foreground">{m.detail}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
