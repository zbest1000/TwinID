'use client';

import * as React from 'react';
import Link from 'next/link';
import { SeverityBadge } from '../../../../components/ui/severity-badge';
import { Button, buttonClasses } from '../../../../components/ui/button';
import { SEVERITY, SEVERITY_ORDER, severityForFinding } from '../../../../lib/severity';
import { cn, safeHref } from '../../../../lib/utils';
import { ATTR_HELP, PERSON_HELP, PERSON_PRIVACY, PERSON_WORD, SIGNAL_HELP, planFor, sourceHelp } from './guidance';
import { signalWord, sourceTypeLabel, type Layout, type MapNode, type Model } from './model';
import { exposesWords } from './describe';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const rank = (n: MapNode) => SEVERITY_ORDER.indexOf(n.severity);

export function findNode(model: Model, layout: Layout, id: string | null): MapNode | undefined {
  if (!id) return undefined;
  return model.nodes.get(id) ?? layout.clusters.get(id);
}

/** Heading + one-line kind for a node (used by the side panel and the mobile sheet). */
export function nodeHeading(model: Model, node: MapNode): { title: string; kind: string } {
  switch (node.kind) {
    case 'signal':
      return { title: node.label, kind: `Your ${signalWord(node.raw?.signalType).toLowerCase()}` };
    case 'attribute':
      return { title: node.label, kind: 'Sensitive data exposed' };
    case 'person':
      return { title: node.label, kind: `${PERSON_WORD[node.raw?.relation ?? ''] ?? 'Linked person'} · tied to you by listings` };
    case 'cluster': {
      const g = node.group ? model.nodes.get(node.group) : undefined;
      return {
        title: `${node.label} places`,
        kind: g
          ? g.kind === 'signal'
            ? `Grouped · your ${signalWord(g.raw?.signalType).toLowerCase()}`
            : g.kind === 'person'
              ? `Grouped · listings that tie you to ${g.label}`
              : `Grouped · ${g.label}`
          : 'Grouped',
      };
    }
    case 'source':
      return { title: node.label, kind: sourceTypeLabel(node.raw?.sourceType) };
    default:
      return { title: 'You', kind: '' };
  }
}

function PlanLink({ plan }: { plan: { href: string; label: string } | null }) {
  if (!plan) return null;
  return (
    <Link href={plan.href} className={buttonClasses('link')}>
      {plan.label}
    </Link>
  );
}

function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('space-y-2', className)}>
      <h3 className="text-2xs font-medium uppercase tracking-[0.06em] text-subtle-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A selectable place row: severity glyph + word, name, type and finding count. */
export function SourceRow({
  node,
  selected,
  onSelect,
  className,
}: {
  node: MapNode;
  selected?: boolean;
  onSelect: (id: string) => void;
  className?: string;
}) {
  const n = node.findings.length || node.raw?.count || 0;
  return (
    <button
      type="button"
      onClick={() => onSelect(node.id)}
      aria-pressed={selected}
      className={cn(
        'row-hover flex w-full min-w-0 items-center gap-3 rounded-md px-2 py-1.5 text-left max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11',
        selected ? 'bg-surface-3' : 'hover:bg-surface-2',
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground" title={node.label}>
          {node.label}
        </span>
        <span className="block truncate text-xs text-subtle-foreground">
          {sourceTypeLabel(node.raw?.sourceType)} · <span className="font-mono tabular-nums">{n}</span> {n === 1 ? 'finding' : 'findings'}
        </span>
      </span>
      <SeverityBadge level={node.severity} className="shrink-0" />
    </button>
  );
}

export function NodeDetail({
  model,
  layout,
  node,
  onSelect,
  onExpand,
  expanded,
}: {
  model: Model;
  layout: Layout;
  node: MapNode;
  onSelect: (id: string) => void;
  onExpand: (group: string) => void;
  expanded: Set<string>;
}) {
  const sortedSources = (ids: string[]) =>
    ids
      .map((id) => model.nodes.get(id)!)
      .filter(Boolean)
      .sort((a, b) => rank(a) - rank(b) || (b.raw?.count ?? 0) - (a.raw?.count ?? 0) || a.label.localeCompare(b.label));

  if (node.kind === 'source') {
    const worst = node.findings[0];
    const total = node.findings.length || node.raw?.count || 0;
    const hiddenIn = layout.visibleOf.get(node.id);
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SeverityBadge level={node.severity} suffix="risk" variant="soft" />
          <span className="text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">{total}</span> {total === 1 ? 'finding' : 'findings'}
          </span>
          {hiddenIn && hiddenIn !== node.id && (
            <button type="button" className={buttonClasses('link')} onClick={() => onSelect(hiddenIn)}>
              Back to group
            </button>
          )}
        </div>

        <Section title="What it shows about you">
          <p className="text-13 text-foreground">This {sourceTypeLabel(node.raw?.sourceType).toLowerCase()} shows {exposesWords(model, node)}.</p>
          {node.parents.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {node.parents.map((pid) => {
                const p = model.nodes.get(pid)!;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onSelect(pid)}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-surface-2 hover:text-foreground max-sm:min-h-9"
                  >
                    <span className="text-foreground">{p.short.replace(/ \d+$/, '')}</span>
                    <span className="truncate font-mono">{p.label}</span>
                  </button>
                );
              })}
            </div>
          )}
          {(node.raw?.title || node.raw?.detail) && (
            <div className="rounded-md border border-border bg-surface-1 px-3 py-2">
              {node.raw?.title && <p className="text-13 font-medium text-foreground">{node.raw.title}</p>}
              {node.raw?.detail && <p className="mt-0.5 text-xs text-muted-foreground">{node.raw.detail}</p>}
            </div>
          )}
        </Section>

        <Section title="What you can do">
          {worst?.riskExplanation && <p className="text-13 text-foreground">{worst.riskExplanation}</p>}
          <p className="text-13 text-muted-foreground">{sourceHelp(node.raw?.sourceType)}</p>
          <PlanLink plan={planFor('source', node.raw?.sourceType)} />
        </Section>

        <Section title={`Related findings${total ? ` (${total})` : ''}`}>
          {node.findings.length > 0 ? (
            <ul className="-mx-2 space-y-0.5">
              {node.findings.slice(0, 5).map((f) => (
                <li key={f.id}>
                  <Link
                    href={`/app/findings?finding=${encodeURIComponent(f.id)}`}
                    className="row-hover flex min-w-0 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2 max-sm:min-h-11"
                  >
                    <span className="min-w-0 flex-1 truncate text-13 text-foreground" title={f.title ?? undefined}>
                      {f.title ?? node.label}
                    </span>
                    <SeverityBadge level={severityForFinding(f)} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-13 text-muted-foreground">Open Findings to review what we found here.</p>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
            <Link href={`/app/findings?q=${encodeURIComponent(node.label)}`} className={buttonClasses('link')}>
              {node.findings.length > 5 ? `See all ${node.findings.length} in Findings` : 'Open in Findings'}
            </Link>
            {node.raw?.url && safeHref(node.raw.url) !== '#' && (
              <a href={safeHref(node.raw.url)} target="_blank" rel="noreferrer noopener" className={buttonClasses('link')}>
                Open the page<span className="sr-only"> (opens in a new tab)</span> ↗
              </a>
            )}
          </div>
        </Section>
      </div>
    );
  }

  if (node.kind === 'cluster') {
    const members = sortedSources(node.members ?? []);
    const canExpand = node.group && !expanded.has(node.group);
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SeverityBadge level={node.severity} variant="soft">
            Worst: {SEVERITY[node.severity].label}
            {node.severity !== 'resolved' && ' risk'}
          </SeverityBadge>
        </div>
        <p className="text-13 text-muted-foreground">
          These {plural(members.length, 'place')} are folded into one node so the map stays readable. Pick one to see what it
          shows, or put them all on the map.
        </p>
        {canExpand && (
          <Button variant="outline" size="sm" onClick={() => onExpand(node.group!)}>
            Show all {members.length} on the map
          </Button>
        )}
        <Section title="Places in this group">
          <ul className="-mx-2 space-y-0.5">
            {members.map((m) => (
              <li key={m.id}>
                <SourceRow node={m} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        </Section>
      </div>
    );
  }

  // signal / attribute
  const places = sortedSources(node.children);
  const isPerson = node.kind === 'person';
  const help = isPerson
    ? PERSON_HELP
    : node.kind === 'attribute'
      ? (node.raw?.attrKind && ATTR_HELP[node.raw.attrKind]) || null
      : (node.raw?.signalType && SIGNAL_HELP[node.raw.signalType]) || null;
  const plan = isPerson
    ? null
    : node.kind === 'attribute'
      ? planFor('attribute', node.raw?.attrKind)
      : planFor('signal', node.raw?.signalType);
  const topFindings = places
    .flatMap((p) => p.findings.slice(0, 1))
    .slice(0, 3);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <SeverityBadge level={node.severity} variant="soft">
          {node.kind === 'attribute' ? `${SEVERITY[node.severity].label} risk` : `Worst place: ${SEVERITY[node.severity].label}`}
        </SeverityBadge>
        <span className="text-xs text-muted-foreground">
          {isPerson ? 'Tied to you by' : 'Shows up in'} <span className="font-mono tabular-nums">{places.length}</span>{' '}
          {places.length === 1 ? 'place' : 'places'}
        </span>
      </div>

      {isPerson && (
        <Section title="How you are linked">
          <p className="text-13 text-foreground">
            {plural(places.length, 'listing')} about {node.label} also {places.length === 1 ? 'names' : 'name'} you
            {node.raw?.relation === 'possible_relative' ? ', and you share a surname or are listed as related' : ''}.
          </p>
          <p className="text-xs text-muted-foreground">{PERSON_PRIVACY}</p>
        </Section>
      )}

      {(help || plan) && (
        <Section title="What you can do">
          {help && <p className="text-13 text-foreground">{help}</p>}
          <PlanLink plan={plan} />
        </Section>
      )}

      <Section title={isPerson ? `Listings that tie you together (${places.length})` : `Where it shows up (${places.length})`}>
        <ul className="-mx-2 space-y-0.5">
          {places.map((p) => (
            <li key={p.id}>
              <SourceRow node={p} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Related findings">
        {topFindings.length > 0 && (
          <ul className="-mx-2 space-y-0.5">
            {topFindings.map((f) => (
              <li key={f.id}>
                <Link
                  href={`/app/findings?finding=${encodeURIComponent(f.id)}`}
                  className="row-hover flex min-w-0 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2 max-sm:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate text-13 text-foreground">{f.title ?? f.sourceName}</span>
                  <SeverityBadge level={severityForFinding(f)} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link href="/app/findings?sort=risk" className={buttonClasses('link')}>
          Review all findings by risk
        </Link>
      </Section>
    </div>
  );
}
