'use client';

import * as React from 'react';
import { SEVERITY, type SeverityLevel } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import {
  R_SIGNAL,
  R_YOU,
  isInner,
  pathFor,
  type Layout,
  type MapNode,
  type Model,
} from './model';
import { describeNode } from './describe';

/**
 * Severity shapes for SVG, on a 12×12 grid centred at 0 — the same shapes as
 * <SeverityGlyph> (diamond / triangle / half circle / ring / check), so the legend glyph
 * and the node shape always agree. Colour comes from `currentColor` (severity tokens).
 */
export function GlyphShape({ level, size = 14 }: { level: SeverityLevel; size?: number }) {
  const s = size / 12;
  return (
    <g transform={`scale(${s}) translate(-6 -6)`}>
      {level === 'critical' && <path d="M6 .4 11.6 6 6 11.6.4 6z" fill="currentColor" />}
      {level === 'high' && <path d="M6 .9 11.6 10.8H.4z" fill="currentColor" />}
      {level === 'medium' && (
        <>
          <circle cx="6" cy="6" r="4.9" className="fill-surface-1" stroke="currentColor" strokeWidth="1.4" />
          <path d="M6 1.1a4.9 4.9 0 0 1 0 9.8z" fill="currentColor" />
        </>
      )}
      {level === 'low' && <circle cx="6" cy="6" r="4.7" className="fill-surface-1" stroke="currentColor" strokeWidth="1.6" />}
      {level === 'resolved' && (
        <>
          <circle cx="6" cy="6" r="5.4" className="fill-surface-1" stroke="currentColor" strokeWidth="1" />
          <path d="M3.4 6.2 5.3 8.1 8.7 4.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </g>
  );
}

export interface FootprintMapProps {
  model: Model;
  layout: Layout;
  /** Node id the map highlights for the current selection (a hidden source maps to its cluster). */
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Draw edges then nodes once (≤600ms). Ignored under reduced motion (CSS). */
  animate: boolean;
}

export function FootprintMap({ model, layout, selectedId, onSelect, animate }: FootprintMapProps) {
  const [hover, setHover] = React.useState<string | null>(null);
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [rovingId, setRovingId] = React.useState<string | null>(layout.order[0] ?? null);
  const refs = React.useRef(new Map<string, SVGGElement>());
  const descId = React.useId();
  const arcId = React.useId();
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // On narrow screens the map scrolls inside its own box: start centred on "You".
  React.useEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);

  // Keep the roving stop on a node that exists (and on the selection when there is one).
  React.useEffect(() => {
    if (selectedId && layout.placed.has(selectedId)) setRovingId(selectedId);
    else if (!rovingId || !layout.placed.has(rovingId)) setRovingId(layout.order[0] ?? null);
  }, [selectedId, layout, rovingId]);

  const active = hover ?? focusId ?? selectedId;
  const lit = pathFor(layout, model, active);
  const nodeOf = (id: string): MapNode | undefined => model.nodes.get(id) ?? layout.clusters.get(id);

  function move(to: number) {
    const id = layout.order[(to + layout.order.length) % layout.order.length];
    if (!id) return;
    setRovingId(id);
    refs.current.get(id)?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent, id: string) {
    const i = layout.order.indexOf(id);
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault();
        move(i + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault();
        move(i - 1);
        break;
      case 'Home':
        e.preventDefault();
        move(0);
        break;
      case 'End':
        e.preventDefault();
        move(layout.order.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onSelect(id);
        break;
      case 'Escape':
        if (selectedId || hover) {
          e.preventDefault();
          setHover(null);
          onSelect(null);
        }
        break;
    }
  }

  const { viewBox: vb } = layout;
  const status = active ? describeNode(model, layout, active) : null;

  return (
    <div className="space-y-3">
      <div ref={scrollRef} className="-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-1">
        <svg
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          role="group"
          aria-label={`Map of your footprint: you, ${model.inner.length - model.people.length} details, ${model.people.length} people tied to you, and ${layout.order.length - model.inner.length} places they show up`}
          aria-describedby={descId}
          className={cn('fp-map mx-auto block h-auto w-full min-w-[600px] select-none', animate && 'fp-draw')}
          style={{ maxWidth: vb.w * 1.25, maxHeight: '78vh' }}
          onMouseLeave={() => setHover(null)}
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelect(null);
          }}
        >
          <style>{MAP_CSS}</style>
          <circle r={layout.rInner} className="fill-none stroke-border" strokeDasharray="2 5" />
          <circle r={layout.rOuter} className="fill-none stroke-border" strokeDasharray="2 5" />

          <g fill="none" strokeLinecap="round">
            {layout.edges.map((e) => {
              const on = lit?.edges.has(e.id);
              if (e.tie) {
                // You → a person: a dashed tie in the accent colour, so family links read at a glance.
                return (
                  <path
                    key={e.id}
                    d={e.d}
                    className="fp-tie stroke-primary transition-[stroke-opacity] duration-150"
                    strokeWidth={on ? 2 : 1.4}
                    strokeDasharray="1 5"
                    strokeOpacity={lit ? (on ? 1 : 0.15) : 0.75}
                  />
                );
              }
              return (
                <path
                  key={e.id}
                  d={e.d}
                  pathLength={1}
                  className={cn('fp-edge transition-[stroke,stroke-opacity] duration-150', on ? 'stroke-primary' : 'stroke-control')}
                  strokeWidth={on ? 1.6 : 1}
                  strokeOpacity={lit ? (on ? 1 : 0.1) : e.primary ? 0.42 : 0.12}
                />
              );
            })}
          </g>

          {layout.peopleArc && (
            <g className="fp-node" aria-hidden>
              <path d={layout.peopleArc.d} className="fill-none stroke-primary" strokeWidth={1.2} strokeOpacity={0.55} strokeLinecap="round" />
              {layout.peopleArc.text && (
                <>
                  <path id={arcId} d={layout.peopleArc.caption} fill="none" />
                  <text
                    className="fill-primary stroke-surface-1"
                    strokeWidth={3}
                    dominantBaseline="central"
                    style={{ font: '600 8.5px var(--font-sans)', letterSpacing: '0.09em', paintOrder: 'stroke', textTransform: 'uppercase' }}
                  >
                    <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">
                      {layout.peopleArc.text}
                    </textPath>
                  </text>
                </>
              )}
            </g>
          )}

          {layout.order.map((id) => {
            const node = nodeOf(id);
            const p = layout.placed.get(id);
            if (!node || !p) return null;
            const inner = isInner(node.kind);
            const label = layout.labels.get(id);
            const isSel = selectedId === id;
            const dim = lit ? !lit.nodes.has(id) : false;
            const size = inner ? R_SIGNAL : 14;
            return (
              <g
                key={id}
                ref={(el) => {
                  if (el) refs.current.set(id, el);
                  else refs.current.delete(id);
                }}
                role="button"
                tabIndex={rovingId === id ? 0 : -1}
                aria-label={describeNode(model, layout, id)}
                aria-pressed={isSel}
                className="fp-node group cursor-pointer outline-none focus-visible:outline-none"
                transform={`translate(${p.x} ${p.y})`}
                onMouseEnter={() => setHover(id)}
                onFocus={() => {
                  setFocusId(id);
                  setRovingId(id);
                }}
                onBlur={() => setFocusId((f) => (f === id ? null : f))}
                onClick={() => onSelect(isSel ? null : id)}
                onKeyDown={(e) => onKeyDown(e, id)}
              >
                <g className="transition-opacity duration-150" opacity={dim ? 0.28 : 1}>
                  {/* generous invisible hit area */}
                  <circle r={inner ? size + 4 : 18} fill="transparent" />
                  {/* keyboard focus ring (focus-visible only) + selection ring */}
                  <circle
                    r={(inner ? size : 10) + 5}
                    className="fill-none stroke-primary opacity-0 group-focus-visible:opacity-100"
                    strokeWidth={2}
                    strokeDasharray="3 3"
                  />
                  {isSel && <circle r={(inner ? size : 10) + 4} className="fill-none stroke-primary" strokeWidth={2} />}

                  {node.kind === 'signal' && (
                    <circle r={size} className="fill-surface-3 stroke-control" strokeWidth={1.2} />
                  )}
                  {node.kind === 'person' && (
                    <>
                      {/* double ring = another person, not a detail of yours */}
                      <circle r={size + 3.5} className="fill-none stroke-primary" strokeWidth={1} strokeOpacity={0.4} />
                      <circle r={size} className="fill-primary-soft stroke-primary" strokeWidth={1.6} />
                      <g transform={`translate(${-size * 0.72} ${-size * 0.72})`}>
                        <circle r={7.5} className="fill-primary" />
                        <circle cy={-1.9} r={2.1} className="fill-primary-foreground" />
                        <path d="M-3.6 4.1a3.6 3.3 0 0 1 7.2 0z" className="fill-primary-foreground" />
                      </g>
                    </>
                  )}
                  {node.kind === 'attribute' && (
                    <rect x={-size} y={-size} width={size * 2} height={size * 2} rx={11} className="fill-surface-3 stroke-control" strokeWidth={1.2} />
                  )}
                  {inner && (
                    <>
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="fill-foreground"
                        style={{ font: '600 10.5px var(--font-sans)' }}
                      >
                        {node.short}
                      </text>
                      {/* worst risk among the places this shows up — shape + colour */}
                      <g transform={`translate(${size * 0.72} ${-size * 0.72})`} className={SEVERITY[node.severity].text}>
                        <circle r={7.5} className="fill-surface-1" />
                        <GlyphShape level={node.severity} size={10} />
                      </g>
                    </>
                  )}

                  {(node.kind === 'source' || node.kind === 'cluster') && (
                    <g className={SEVERITY[node.severity].text}>
                      {node.kind === 'cluster' && (
                        <circle r={11} className="fill-surface-1 stroke-control" strokeDasharray="2 2.5" strokeWidth={1.2} />
                      )}
                      <GlyphShape level={node.severity} size={node.kind === 'cluster' ? 11 : 14} />
                    </g>
                  )}
                </g>

                {label && (
                  <g className="transition-opacity duration-150" opacity={dim ? 0.35 : 1}>
                    {label.leader && (
                      <path d={offsetPath(label.leader, p.x, p.y)} className="fill-none stroke-border" strokeWidth={1} />
                    )}
                    <text
                      x={round(label.x - p.x)}
                      y={round(label.y - p.y)}
                      textAnchor={label.anchor}
                      transform={label.rotate !== undefined ? `rotate(${label.rotate} ${round(label.x - p.x)} ${round(label.y - p.y)})` : undefined}
                      dominantBaseline="central"
                      className={cn(
                        node.kind === 'cluster' ? 'fill-foreground' : 'fill-muted-foreground',
                        (isSel || active === id) && 'fill-foreground',
                      )}
                      style={{ font: `${node.kind === 'cluster' || isSel ? 500 : 400} 11px var(--font-sans)` }}
                    >
                      {label.text}
                      {label.truncated && <title>{node.label}</title>}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* You */}
          <g className="fp-node" aria-hidden>
            <circle r={R_YOU} className="fill-primary" />
            <text textAnchor="middle" dominantBaseline="central" className="fill-primary-foreground" style={{ font: '600 12px var(--font-sans)' }}>
              You
            </text>
          </g>
        </svg>
      </div>
      <p id={descId} className="text-xs text-subtle-foreground" aria-live="polite">
        {status ?? (
          <>
            Hover, tap or tab to a node to trace its path. Arrow keys move between nodes, Enter opens details, Escape clears.
            {model.people.length > 0 &&
              ` The ringed nodes are people that listings tie to you${model.hiddenPeople > 0 ? ` (the ${model.people.length} most linked of ${model.people.length + model.hiddenPeople})` : ''}.`}
            {layout.clusters.size > 0 && ' Large groups are folded into “+N more” so the map stays readable; the List view has all of them.'}
          </>
        )}
      </p>
    </div>
  );
}

/** Leader paths are stored in map coordinates; nodes draw in their own translated frame. */
function offsetPath(d: string, dx: number, dy: number) {
  return d.replace(/([ML])(-?[\d.]+) (-?[\d.]+)/g, (_, c: string, x: string, y: string) => `${c}${round(+x - dx)} ${round(+y - dy)}`);
}
const round = (n: number) => Math.round(n * 10) / 10;

// One-time draw-in: edges trace out (0–320ms), then nodes fade in (220–520ms).
// The reduced-motion block in globals.css collapses these to an instant, static map.
const MAP_CSS = `
.fp-draw .fp-edge { stroke-dasharray: 1; stroke-dashoffset: 1; animation: fp-edge 320ms cubic-bezier(0.23,1,0.32,1) forwards; }
.fp-draw .fp-node, .fp-draw .fp-tie { opacity: 0; animation: fp-node 300ms cubic-bezier(0.23,1,0.32,1) 220ms forwards; }
@keyframes fp-edge { to { stroke-dashoffset: 0; } }
@keyframes fp-node { to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .fp-draw .fp-edge { animation: none; stroke-dasharray: none; stroke-dashoffset: 0; }
  .fp-draw .fp-node, .fp-draw .fp-tie { animation: none; opacity: 1; }
}
`;
