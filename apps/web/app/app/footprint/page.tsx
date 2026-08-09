'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ApiError,
  footprintApi,
  type FootprintGraph,
  type FootprintNode,
} from '../../../lib/api';
import { safeHref } from '../../../lib/utils';
import { EmptyState } from '../../../components/ui/empty-state';
import { Card, CardContent } from '../../../components/ui/card';

const SIGNAL_COLORS: Record<string, string> = {
  email: '#0ea5e9',
  phone: '#22c55e',
  name: '#f59e0b',
  username: '#a855f7',
  employer: '#14b8a6',
  school: '#ec4899',
  location: '#ef4444',
};
const signalColor = (t?: string) => (t && SIGNAL_COLORS[t]) || '#94a3b8';
const riskColor = (r = 0) => (r >= 70 ? '#ef4444' : r >= 40 ? '#f59e0b' : '#22c55e');
const riskLabel = (r = 0) => (r >= 70 ? 'High' : r >= 40 ? 'Moderate' : 'Low');

const VIEW = 1000;
const CX = 500;
const CY = 500;
const R_SIGNAL = 200;
const R_SOURCE = 420;

interface Placed {
  x: number;
  y: number;
  node: FootprintNode;
  r: number;
}

export default function FootprintPage() {
  const [graph, setGraph] = useState<FootprintGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<FootprintNode | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const g = await footprintApi.graph();
        if (alive) setGraph(g);
      } catch (err) {
        if (alive) setError(err instanceof ApiError ? err.message : 'Could not load your footprint.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Radial layout: YOU center → signals inner ring → sources outer ring, sources
  // ordered by the signal they hang off so they cluster into readable spokes.
  const { placed, edges, neighbors } = useMemo(() => {
    const placedMap = new Map<string, Placed>();
    const nbr = new Map<string, Set<string>>();
    if (!graph) return { placed: placedMap, edges: [] as Array<{ a: Placed; b: Placed; color: string; id: string }>, neighbors: nbr };

    const link = (x: string, y: string) => {
      (nbr.get(x) ?? nbr.set(x, new Set()).get(x)!).add(y);
      (nbr.get(y) ?? nbr.set(y, new Set()).get(y)!).add(x);
    };
    for (const e of graph.edges) link(e.from, e.to);

    const signals = graph.nodes.filter((n) => n.type === 'signal');
    const sources = graph.nodes.filter((n) => n.type === 'source');

    placedMap.set('you', { x: CX, y: CY, r: 34, node: graph.nodes.find((n) => n.id === 'you')! });

    // Signals evenly spaced on the inner ring (well-separated labels).
    const signalAngle = new Map<string, number>();
    signals.forEach((n, i) => {
      const a = -Math.PI / 2 + (i / Math.max(signals.length, 1)) * Math.PI * 2;
      signalAngle.set(n.id, a);
      placedMap.set(n.id, { x: CX + R_SIGNAL * Math.cos(a), y: CY + R_SIGNAL * Math.sin(a), r: 19, node: n });
    });
    // Sources evenly spaced on the outer ring, ORDERED by the signal they primarily hang
    // off (lowest-angle connected signal) so same-signal sources sit together as an arc.
    const primaryAngle = (id: string) => {
      const conns = graph.edges.filter((e) => e.to === id && signalAngle.has(e.from));
      return conns.length ? Math.min(...conns.map((e) => signalAngle.get(e.from)!)) : Math.PI * 3;
    };
    const sorted = [...sources].sort(
      (a, b) => primaryAngle(a.id) - primaryAngle(b.id) || a.label.localeCompare(b.label),
    );
    sorted.forEach((n, j) => {
      const a = -Math.PI / 2 + (j / Math.max(sorted.length, 1)) * Math.PI * 2;
      const ring = j % 2; // gentle two-ring stagger so dense arcs don't collide
      const rad = R_SOURCE + ring * 30;
      const r = 9 + Math.min(Math.sqrt(n.count ?? 1) * 3.2, 14);
      placedMap.set(n.id, { x: CX + rad * Math.cos(a), y: CY + rad * Math.sin(a), r, node: n });
    });

    const es: Array<{ a: Placed; b: Placed; color: string; id: string }> = [];
    for (const e of graph.edges) {
      const a = placedMap.get(e.from);
      const b = placedMap.get(e.to);
      if (!a || !b) continue;
      const color = a.node.type === 'identity' ? signalColor(b.node.signalType) : signalColor(a.node.signalType);
      es.push({ a, b, color, id: `${e.from}>${e.to}` });
    }
    return { placed: placedMap, edges: es, neighbors: nbr };
  }, [graph]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground text-sm">
        Mapping your footprint…
      </div>
    );
  }
  if (error) return <EmptyState title="Couldn't load your footprint" description={error} />;
  if (!graph || graph.stats.findings === 0) {
    return (
      <EmptyState
        title="No footprint to map yet"
        description="Run a scan and your exposures will appear here as a live graph of how your identity spreads across the internet."
        action={<Link href="/app" className="text-primary text-sm underline">Go to dashboard →</Link>}
      />
    );
  }

  const active = hover ?? selected?.id ?? null;
  const isLit = (id: string) => !active || id === active || neighbors.get(active)?.has(id);
  const placedList = [...placed.values()];
  const sourceTypes = Object.entries(graph.stats.byType).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Your footprint</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          How your identity moves across the internet: <span className="font-medium">you</span> → the
          signals that identify you → every source exposing them. Hover a node to trace its reach; click a
          source to act on it.
        </p>
      </div>

      {/* Stat strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { k: 'Signals', v: graph.stats.signals },
          { k: 'Sources', v: graph.stats.sources },
          { k: 'Exposures', v: graph.stats.findings },
          { k: 'Top risk', v: graph.stats.topRiskSource ?? '—' },
        ].map((s) => (
          <Card key={s.k}>
            <CardContent className="px-4 py-3">
              <div className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">{s.k}</div>
              <div className="mt-0.5 truncate text-lg font-semibold" title={String(s.v)}>{s.v}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardContent className="p-2 sm:p-4">
            <div className="text-foreground/90 relative w-full">
              <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="h-auto w-full" style={{ maxHeight: '72vh' }}>
                <defs>
                  <radialGradient id="fp-bg" cx="50%" cy="50%" r="58%">
                    <stop offset="0%" stopColor="#6366f1" stopOpacity="0.14" />
                    <stop offset="55%" stopColor="#6366f1" stopOpacity="0.04" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                  </radialGradient>
                </defs>
                {/* depth: soft glow + faint guide rings */}
                <circle cx={CX} cy={CY} r={R_SOURCE + 60} fill="url(#fp-bg)" />
                <circle cx={CX} cy={CY} r={R_SIGNAL} fill="none" stroke="currentColor" strokeOpacity={0.05} />
                <circle cx={CX} cy={CY} r={R_SOURCE} fill="none" stroke="currentColor" strokeOpacity={0.05} />
                {/* edges */}
                <g strokeLinecap="round" fill="none">
                  {edges.map((e) => {
                    const touches = !active || e.a.node.id === active || e.b.node.id === active;
                    const mx = (e.a.x + e.b.x) / 2 + (CX - (e.a.x + e.b.x) / 2) * 0.12;
                    const my = (e.a.y + e.b.y) / 2 + (CY - (e.a.y + e.b.y) / 2) * 0.12;
                    return (
                      <path
                        key={e.id}
                        d={`M${e.a.x},${e.a.y} Q${mx},${my} ${e.b.x},${e.b.y}`}
                        stroke={e.color}
                        strokeWidth={touches && active ? 2.4 : 1.1}
                        strokeOpacity={active ? (touches ? 0.9 : 0.05) : 0.28}
                        style={{ transition: 'stroke-opacity .15s, stroke-width .15s' }}
                      />
                    );
                  })}
                </g>
                {/* nodes */}
                <g>
                  {placedList.map((p) => {
                    const lit = isLit(p.node.id);
                    const fill =
                      p.node.type === 'identity'
                        ? '#6366f1'
                        : p.node.type === 'signal'
                          ? signalColor(p.node.signalType)
                          : riskColor(p.node.risk);
                    const isSource = p.node.type === 'source';
                    return (
                      <g
                        key={p.node.id}
                        style={{ cursor: isSource ? 'pointer' : 'default', transition: 'opacity .15s' }}
                        opacity={lit ? 1 : 0.18}
                        onMouseEnter={() => setHover(p.node.id)}
                        onMouseLeave={() => setHover(null)}
                        onClick={() => isSource && setSelected(p.node)}
                      >
                        {p.node.type === 'identity' && (
                          <circle cx={p.x} cy={p.y} r={p.r + 8} fill="#6366f1" opacity={0.18} />
                        )}
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={p.r}
                          fill={fill}
                          stroke={selected?.id === p.node.id ? '#fff' : 'rgba(255,255,255,.55)'}
                          strokeWidth={selected?.id === p.node.id ? 3 : 1.5}
                        />
                        {/* labels: identity + signals always; sources only when lit/active */}
                        {(p.node.type !== 'source' || p.node.id === active) && (
                          <text
                            x={p.x}
                            y={p.node.type === 'identity' ? p.y + 4 : p.y - p.r - 6}
                            textAnchor="middle"
                            fill="currentColor"
                            fontSize={p.node.type === 'identity' ? 20 : 15}
                            fontWeight={p.node.type === 'identity' ? 700 : 500}
                            style={{ pointerEvents: 'none' }}
                          >
                            {p.node.type === 'identity' ? 'YOU' : p.node.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          </CardContent>
        </Card>

        {/* Legend + detail panel */}
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-3 px-4 py-4 text-sm">
              <div className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">Signals</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                {Object.entries(SIGNAL_COLORS).map(([t, c]) => (
                  <span key={t} className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />
                    <span className="capitalize">{t}</span>
                  </span>
                ))}
              </div>
              <div className="text-muted-foreground mt-2 text-[11px] font-medium uppercase tracking-wide">Source risk</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                {[
                  { c: '#22c55e', l: 'Low' },
                  { c: '#f59e0b', l: 'Moderate' },
                  { c: '#ef4444', l: 'High' },
                ].map((x) => (
                  <span key={x.l} className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: x.c }} />
                    {x.l}
                  </span>
                ))}
              </div>
              <p className="text-muted-foreground pt-1 text-xs">Dot size = number of exposures at that source.</p>
            </CardContent>
          </Card>

          {selected ? (
            <Card>
              <CardContent className="space-y-2 px-4 py-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{selected.label}</div>
                    <div className="text-muted-foreground text-xs capitalize">{selected.sourceType}</div>
                  </div>
                  <button onClick={() => setSelected(null)} className="text-muted-foreground text-xs hover:underline">
                    close
                  </button>
                </div>
                <div className="flex items-center gap-3 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: riskColor(selected.risk) }} />
                    {riskLabel(selected.risk)} risk
                  </span>
                  <span className="text-muted-foreground text-xs">{selected.count} exposure{selected.count === 1 ? '' : 's'}</span>
                </div>
                <div className="flex flex-wrap gap-3 pt-2">
                  {selected.url && (
                    <a href={safeHref(selected.url)} target="_blank" rel="noreferrer noopener" className="text-primary text-xs underline">
                      Open source →
                    </a>
                  )}
                  <Link href="/app/findings" className="text-primary text-xs underline">
                    See exposures →
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="px-4 py-4 text-sm">
                <div className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">By source type</div>
                <ul className="mt-2 space-y-1">
                  {sourceTypes.map(([t, n]) => (
                    <li key={t} className="flex items-center justify-between">
                      <span className="capitalize">{t.replace(/_/g, ' ')}</span>
                      <span className="text-muted-foreground tabular-nums">{n}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground pt-3 text-xs">Click any source in the graph for details and removal.</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
