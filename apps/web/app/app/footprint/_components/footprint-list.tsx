'use client';

import * as React from 'react';
import { SeverityBadge, SeverityGlyph } from '../../../../components/ui/severity-badge';
import { SEVERITY, SEVERITY_ORDER, type SeverityLevel } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import { PERSON_WORD } from './guidance';
import { signalWord, type Model } from './model';
import { SourceRow } from './node-detail';

const LIST_CAP = 8;

/**
 * The non-visual equivalent of the map: the same data as a grouped list — each detail
 * (or exposed data), then every place it shows up. Selection is shared with the map.
 */
export function FootprintList({
  model,
  selectedId,
  onSelect,
}: {
  model: Model;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const direct = model.groups.find((g) => g.key === 'you');
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());
  return (
    <div className="space-y-3">
      {model.inner.map((id) => {
        const n = model.nodes.get(id)!;
        const headId = `fp-list-${id}`;
        const sources = n.children
          .map((c) => model.nodes.get(c)!)
          .sort(
            (a, b) =>
              SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
              (b.raw?.count ?? 0) - (a.raw?.count ?? 0) ||
              a.label.localeCompare(b.label),
          );
        return (
          <section key={id} aria-labelledby={headId} className="rounded-lg border border-border bg-surface-1">
            <div
              className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2.5',
                selectedId === id && 'bg-surface-2',
              )}
            >
              <h2 id={headId} className="min-w-0 flex-1 text-sm">
                <button
                  type="button"
                  onClick={() => onSelect(id)}
                  aria-pressed={selectedId === id}
                  className="inline-flex max-w-full items-baseline gap-2 text-left hover:underline max-sm:min-h-11 max-sm:items-center"
                >
                  <span className="font-medium text-foreground">
                    {n.kind === 'signal' ? signalWord(n.raw?.signalType) : n.kind === 'person' ? (PERSON_WORD[n.raw?.relation ?? ''] ?? 'Linked person') : 'Exposed data'}
                  </span>
                  <span className={cn('truncate text-muted-foreground', n.kind === 'signal' && 'font-mono text-13')}>{n.label}</span>
                </button>
              </h2>
              <span className="text-xs text-subtle-foreground">
                <span className="font-mono tabular-nums">{sources.length}</span> {sources.length === 1 ? 'place' : 'places'}
              </span>
              <SeverityBadge level={n.severity}>
                {n.kind === 'attribute' ? `${SEVERITY[n.severity].label} risk` : `Worst: ${SEVERITY[n.severity].label}`}
              </SeverityBadge>
            </div>
            <ul id={`${headId}-items`} className="grid gap-0.5 p-2 sm:grid-cols-2">
              {(sources.length > LIST_CAP + 2 && !open.has(id) && !sources.slice(LIST_CAP).some((s) => s.id === selectedId)
                ? sources.slice(0, LIST_CAP)
                : sources
              ).map((s) => (
                <li key={s.id} className="min-w-0">
                  <SourceRow node={s} selected={selectedId === s.id} onSelect={onSelect} />
                </li>
              ))}
            </ul>
            {sources.length > LIST_CAP + 2 && (
              <div className="border-t border-border px-4 py-2">
                <button
                  type="button"
                  aria-expanded={open.has(id)}
                  aria-controls={`${headId}-items`}
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  className="text-13 text-primary hover:underline max-sm:min-h-11"
                >
                  {open.has(id) ? 'Show fewer' : `Show all ${sources.length} places`}
                </button>
              </div>
            )}
          </section>
        );
      })}
      {direct && direct.sources.length > 0 && (
        <section aria-labelledby="fp-list-direct" className="rounded-lg border border-border bg-surface-1">
          <div className="border-b border-border px-4 py-2.5">
            <h2 id="fp-list-direct" className="text-sm font-medium text-foreground">
              Found without a matching detail
            </h2>
          </div>
          <ul className="grid gap-0.5 p-2 sm:grid-cols-2">
            {direct.sources.map((sid) => {
              const s = model.nodes.get(sid)!;
              return (
                <li key={sid} className="min-w-0">
                  <SourceRow node={s} selected={selectedId === sid} onSelect={onSelect} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Legend: severity is glyph + word (the glyph is also the node shape on the map), plus node kinds. */
export function FootprintLegend({ levels, className }: { levels: SeverityLevel[]; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground', className)}>
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Risk">
        {levels.map((l) => (
          <li key={l} className={cn('inline-flex items-center gap-1.5 font-medium', SEVERITY[l].text)}>
            <SeverityGlyph level={l} />
            {SEVERITY[l].label}
          </li>
        ))}
      </ul>
      <span aria-hidden className="hidden h-3 w-px bg-border sm:block" />
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Node kinds">
        <li className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <circle cx="6" cy="6" r="5" className="fill-surface-3 stroke-control" />
          </svg>
          Your detail
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <rect x="1" y="1" width="10" height="10" rx="3" className="fill-surface-3 stroke-control" />
          </svg>
          Exposed data
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
            <circle cx="7" cy="7" r="6.4" className="fill-none stroke-primary" strokeOpacity="0.4" />
            <circle cx="7" cy="7" r="4.4" className="fill-primary-soft stroke-primary" />
          </svg>
          Person tied to you
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <circle cx="6" cy="6" r="5" className="fill-none stroke-control" strokeDasharray="2 2" />
          </svg>
          Grouped
        </li>
      </ul>
    </div>
  );
}
