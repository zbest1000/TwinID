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
const attrColor = (sev?: string) => (sev === 'high' ? '#dc2626' : '#f59e0b');

// Per-attribute guidance shown when an exposed-data node is selected.
const ATTR_HELP: Record<string, string> = {
  credential: 'A password of yours was exposed in a breach. Change it anywhere you reused it and turn on MFA.',
  malware:
    'Your credentials were captured by info-stealer malware. Assume every password saved on the affected device is compromised — rotate them all and turn on MFA.',
  ssn: 'Your Social Security number appears in exposed data. Consider a credit freeze and watch for identity theft.',
  payment: 'Payment or bank details were exposed. Monitor statements and consider replacing the card.',
  address: 'Your physical address is exposed. Removing broker listings is the fastest way to reduce this.',
  dob: 'Your date of birth is exposed — a common identity-verification field. Be alert to it in scam attempts.',
  location: 'Location or IP data tied to you is exposed.',
  security_qa: 'Security questions or answers were exposed. Change them anywhere you reused them.',
  relative: 'A relative was inferred from a public listing — data brokers link family to build a profile of you.',
};

const VIEW = 1000;
const CX = 500;
const CY = 500;
const R_INNER = 210;
const R_SOURCE = 430;

interface Placed {
  x: number;
  y: number;
  r: number;
  node: FootprintNode;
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

  const { placed, edges, neighbors, nodeById } = useMemo(() => {
    const placedMap = new Map<string, Placed>();
    const nbr = new Map<string, Set<string>>();
    const byId = new Map<string, FootprintNode>();
    if (!graph) return { placed: placedMap, edges: [] as Array<{ a: Placed; b: Placed; color: string; id: string }>, neighbors: nbr, nodeById: byId };
    for (const n of graph.nodes) byId.set(n.id, n);

    const link = (x: string, y: string) => {
      (nbr.get(x) ?? nbr.set(x, new Set()).get(x)!).add(y);
      (nbr.get(y) ?? nbr.set(y, new Set()).get(y)!).add(x);
    };
    for (const e of graph.edges) link(e.from, e.to);

    // Inner ring = your signals, then the attributes exposed about you.
    const inner = [
      ...graph.nodes.filter((n) => n.type === 'signal'),
      ...graph.nodes.filter((n) => n.type === 'attribute'),
    ];
    const sources = graph.nodes.filter((n) => n.type === 'source');

    placedMap.set('you', { x: CX, y: CY, r: 34, node: byId.get('you')! });

    const innerAngle = new Map<string, number>();
    inner.forEach((n, i) => {
      const a = -Math.PI / 2 + (i / Math.max(inner.length, 1)) * Math.PI * 2;
      innerAngle.set(n.id, a);
      const r = n.type === 'attribute' ? 15 : 19;
      placedMap.set(n.id, { x: CX + R_INNER * Math.cos(a), y: CY + R_INNER * Math.sin(a), r, node: n });
    });

    const primaryAngle = (id: string) => {
      const conns = graph.edges.filter((e) => e.to === id && innerAngle.has(e.from));
      return conns.length ? Math.min(...conns.map((e) => innerAngle.get(e.from)!)) : Math.PI * 3;
    };
    const sorted = [...sources].sort(
      (a, b) => primaryAngle(a.id) - primaryAngle(b.id) || a.label.localeCompare(b.label),
    );
    sorted.forEach((n, j) => {
      const a = -Math.PI / 2 + (j / Math.max(sorted.length, 1)) * Math.PI * 2;
      const rad = R_SOURCE + (j % 2) * 30;
      const r = 9 + Math.min(Math.sqrt(n.count ?? 1) * 3.2, 14);
      placedMap.set(n.id, { x: CX + rad * Math.cos(a), y: CY + rad * Math.sin(a), r, node: n });
    });

    const es: Array<{ a: Placed; b: Placed; color: string; id: string }> = [];
    for (const e of graph.edges) {
      const a = placedMap.get(e.from);
      const b = placedMap.get(e.to);
      if (!a || !b) continue;
      const inner2 = a.node.type === 'identity' ? b : a;
      const color =
        inner2.node.type === 'attribute'
          ? attrColor(inner2.node.severity)
          : signalColor(inner2.node.signalType);
      es.push({ a, b, color, id: `${e.from}>${e.to}` });
    }
    return { placed: placedMap, edges: es, neighbors: nbr, nodeById: byId };
  }, [graph]);

  if (loading) {
    return <div className="text-muted-foreground flex h-64 items-center justify-center text-sm">Mapping your footprint…</div>;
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

  // Sources connected to the selected signal/attribute (for its detail panel).
  const connectedSources = selected
    ? [...(neighbors.get(selected.id) ?? [])]
        .map((id) => nodeById.get(id))
        .filter((n): n is FootprintNode => !!n && n.type === 'source')
        .sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0))
    : [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Your footprint</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          How your identity moves across the internet — and what it reveals. <span className="font-medium">You</span> →
          the signals that identify you → the sources exposing them, plus the sensitive data those sources reveal
          (a leaked password, an address, a relative). Click any node for details.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { k: 'Signals', v: graph.stats.signals },
          { k: 'Sources', v: graph.stats.sources },
          { k: 'Data exposed', v: graph.stats.attributes },
          { k: 'Password leaks', v: graph.stats.credentialLeaks },
        ].map((s) => (
          <Card key={s.k}>
            <CardContent className="px-4 py-3">
              <div className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">{s.k}</div>
              <div className="mt-0.5 truncate text-lg font-semibold">{s.v}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardContent className="p-2 sm:p-4">
            <div className="text-foreground/90 relative w-full">
              <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="h-auto w-full" style={{ maxHeight: '74vh' }}>
                <defs>
                  <radialGradient id="fp-bg" cx="50%" cy="50%" r="58%">
                    <stop offset="0%" stopColor="#6366f1" stopOpacity="0.14" />
                    <stop offset="55%" stopColor="#6366f1" stopOpacity="0.04" />
                    <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <circle cx={CX} cy={CY} r={R_SOURCE + 60} fill="url(#fp-bg)" />
                <circle cx={CX} cy={CY} r={R_INNER} fill="none" stroke="currentColor" strokeOpacity={0.05} />
                <circle cx={CX} cy={CY} r={R_SOURCE} fill="none" stroke="currentColor" strokeOpacity={0.05} />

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
                        strokeOpacity={active ? (touches ? 0.9 : 0.05) : 0.26}
                        style={{ transition: 'stroke-opacity .15s, stroke-width .15s' }}
                      />
                    );
                  })}
                </g>

                <g>
                  {placedList.map((p) => {
                    const n = p.node;
                    const lit = isLit(n.id);
                    const clickable = n.type !== 'identity';
                    const fill =
                      n.type === 'identity'
                        ? '#6366f1'
                        : n.type === 'signal'
                          ? signalColor(n.signalType)
                          : n.type === 'attribute'
                            ? attrColor(n.severity)
                            : riskColor(n.risk);
                    const showLabel = n.type !== 'source' || n.id === active;
                    const selStroke = selected?.id === n.id;
                    return (
                      <g
                        key={n.id}
                        style={{ cursor: clickable ? 'pointer' : 'default', transition: 'opacity .15s' }}
                        opacity={lit ? 1 : 0.16}
                        onMouseEnter={() => setHover(n.id)}
                        onMouseLeave={() => setHover(null)}
                        onClick={() => clickable && setSelected(n)}
                      >
                        {n.type === 'identity' && <circle cx={p.x} cy={p.y} r={p.r + 8} fill="#6366f1" opacity={0.18} />}
                        {n.type === 'attribute' ? (
                          <rect
                            x={p.x - p.r}
                            y={p.y - p.r}
                            width={p.r * 2}
                            height={p.r * 2}
                            rx={5}
                            fill={fill}
                            stroke={selStroke ? '#fff' : 'rgba(255,255,255,.6)'}
                            strokeWidth={selStroke ? 3 : 1.5}
                          />
                        ) : (
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={p.r}
                            fill={fill}
                            stroke={selStroke ? '#fff' : 'rgba(255,255,255,.55)'}
                            strokeWidth={selStroke ? 3 : 1.5}
                          />
                        )}
                        {showLabel && (
                          <text
                            x={p.x}
                            y={n.type === 'identity' ? p.y + 4 : p.y - p.r - 6}
                            textAnchor="middle"
                            fill="currentColor"
                            fontSize={n.type === 'identity' ? 20 : 14}
                            fontWeight={n.type === 'identity' ? 700 : 500}
                            style={{ pointerEvents: 'none' }}
                          >
                            {n.type === 'identity' ? 'YOU' : n.label}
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
              <div className="text-muted-foreground mt-2 text-[11px] font-medium uppercase tracking-wide">Exposed data</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: '#dc2626' }} /> High (leak)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: '#f59e0b' }} /> Sensitive
                </span>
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
            </CardContent>
          </Card>

          {selected && selected.type === 'source' ? (
            <Card>
              <CardContent className="space-y-2 px-4 py-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{selected.title || selected.label}</div>
                    <div className="text-muted-foreground text-xs capitalize">
                      {(selected.sourceType ?? 'source').replace(/_/g, ' ')}
                    </div>
                  </div>
                  <button onClick={() => setSelected(null)} className="text-muted-foreground text-xs hover:underline">close</button>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: riskColor(selected.risk) }} />
                    {riskLabel(selected.risk)} risk
                  </span>
                  <span className="text-muted-foreground text-xs">{selected.count} exposure{selected.count === 1 ? '' : 's'}</span>
                  {selected.detail && /stealer.?log|malware/i.test(selected.detail) && (
                    <span className="text-danger rounded bg-danger/10 px-1.5 py-0.5 text-[11px] font-semibold">Malware</span>
                  )}
                  {selected.detail && /sensitive/i.test(selected.detail) && (
                    <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: '#b45309', background: 'rgba(245,158,11,.12)' }}>Sensitive</span>
                  )}
                </div>
                {selected.detail && <p className="text-muted-foreground text-xs leading-relaxed">{selected.detail}</p>}
                <div className="flex flex-wrap gap-3 pt-1">
                  {selected.url && (
                    <a href={safeHref(selected.url)} target="_blank" rel="noreferrer noopener" className="text-primary text-xs underline">Open source →</a>
                  )}
                  <Link href="/app/findings" className="text-primary text-xs underline">See exposures →</Link>
                </div>
              </CardContent>
            </Card>
          ) : selected ? (
            <Card>
              <CardContent className="space-y-2 px-4 py-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{selected.label}</div>
                    <div className="text-muted-foreground text-xs">
                      {selected.type === 'attribute'
                        ? `Exposed data${selected.severity === 'high' ? ' · high severity' : ''}`
                        : `Your ${selected.signalType}`}
                    </div>
                  </div>
                  <button onClick={() => setSelected(null)} className="text-muted-foreground text-xs hover:underline">close</button>
                </div>
                {selected.type === 'attribute' && selected.attrKind && ATTR_HELP[selected.attrKind] && (
                  <p className={`text-xs leading-relaxed ${selected.severity === 'high' ? 'text-danger' : 'text-muted-foreground'}`}>
                    {ATTR_HELP[selected.attrKind]}
                  </p>
                )}
                <div className="text-muted-foreground pt-1 text-[11px] font-medium uppercase tracking-wide">
                  Exposed at {connectedSources.length} source{connectedSources.length === 1 ? '' : 's'}
                </div>
                <ul className="space-y-1">
                  {connectedSources.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2">
                      <button className="truncate text-left hover:underline" onClick={() => setSelected(s)}>{s.label}</button>
                      <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: riskColor(s.risk) }} />
                    </li>
                  ))}
                </ul>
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
                <p className="text-muted-foreground pt-3 text-xs">Click any node — a signal, an exposed-data tile, or a source — for details.</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
