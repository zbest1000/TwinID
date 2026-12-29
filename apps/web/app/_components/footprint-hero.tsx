import * as React from 'react';
import { StatusPill } from '../../components/ui/status-pill';
import { cn } from '../../lib/utils';
import s from './landing.module.css';

/**
 * The landing hero visual: a small, self-contained rendition of the product's
 * radial footprint map, with one finding resolving from "Awaiting response" to
 * "Verified gone". Server-rendered SVG + CSS; plays once (≈1.1s) and the resting
 * frame is the finished picture. Example data for a fictional person.
 */

type Level = 'critical' | 'high' | 'medium' | 'low' | 'resolved';

const W = 600;
const H = 412;
const CX = 300;
const CY = 200;
const R_INNER = 82;
const RX_OUTER = 176;
const RY_OUTER = 158;

interface Identifier {
  key: string;
  label: string;
  angle: number;
  sources: Array<{ label: string; angle: number; level: Level; resolves?: boolean }>;
}

const IDENTIFIERS: Identifier[] = [
  {
    key: 'email',
    label: 'Email',
    angle: -55,
    sources: [
      { label: '2019 breach', angle: -74, level: 'critical' },
      { label: 'Paste site', angle: -40, level: 'high' },
    ],
  },
  {
    key: 'name',
    label: 'Name',
    angle: 14,
    sources: [
      { label: 'People-search', angle: 0, level: 'high', resolves: true },
      { label: 'Lookup site', angle: 27, level: 'medium' },
    ],
  },
  {
    key: 'phone',
    label: 'Phone',
    angle: 95,
    sources: [
      { label: 'Caller-ID site', angle: 78, level: 'medium' },
      { label: 'Old directory', angle: 110, level: 'low' },
    ],
  },
  {
    key: 'address',
    label: 'Address',
    angle: 165,
    sources: [
      { label: 'County site', angle: 147, level: 'low' },
      { label: 'Data broker', angle: 178, level: 'high' },
    ],
  },
  {
    key: 'username',
    label: 'Username',
    angle: -125,
    sources: [
      { label: 'Code host', angle: -143, level: 'low' },
      { label: 'Bike forum', angle: -108, level: 'medium' },
    ],
  },
];

const r1 = (n: number) => Math.round(n * 10) / 10;
const rad = (deg: number) => (deg * Math.PI) / 180;
const onCircle = (deg: number, r: number) => ({ x: r1(CX + r * Math.cos(rad(deg))), y: r1(CY + r * Math.sin(rad(deg))) });
const onEllipse = (deg: number) => ({
  x: r1(CX + RX_OUTER * Math.cos(rad(deg))),
  y: r1(CY + RY_OUTER * Math.sin(rad(deg))),
});

const LEVEL_CLASS: Record<Level, string> = {
  critical: 'fill-critical stroke-critical',
  high: 'fill-high stroke-high',
  medium: 'fill-medium stroke-medium',
  low: 'fill-low stroke-low',
  resolved: 'fill-resolved stroke-resolved',
};

/** Severity glyph (shape carries meaning, not just colour), centred on 0,0. */
function Glyph({ level }: { level: Level }) {
  const c = LEVEL_CLASS[level];
  switch (level) {
    case 'critical':
      return <path d="M0 -6.5 6.5 0 0 6.5 -6.5 0z" className={c} strokeWidth="0" />;
    case 'high':
      return <path d="M0 -6.2 6.4 5.2H-6.4z" className={c} strokeWidth="0" />;
    case 'medium':
      return (
        <>
          <circle r="5.4" className={cn(c, 'fill-none')} strokeWidth="1.6" />
          <path d="M0 -5.4a5.4 5.4 0 0 1 0 10.8z" className={c} strokeWidth="0" />
        </>
      );
    case 'low':
      return <circle r="5" className={cn(c, 'fill-none')} strokeWidth="1.6" />;
    case 'resolved':
      return (
        <>
          <circle r="7" className="fill-resolved-soft stroke-resolved" strokeWidth="1.4" />
          <path d="M-3.2 0.2 -1 2.4 3.4 -2.3" className="fill-none stroke-resolved" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
  }
}

function delay(ms: number): React.CSSProperties {
  return { animationDelay: `${ms}ms` };
}

function FootprintMap() {
  let outerIndex = 0;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Example footprint map: you in the centre, five details you shared on the inner ring, and the ten places they appear on the outer ring. The people-search listing is marked verified gone."
      className="block h-auto w-full select-none"
    >
      {/* Guides */}
      <circle cx={CX} cy={CY} r={R_INNER} className="fill-none stroke-border" strokeDasharray="2 4" />
      <ellipse cx={CX} cy={CY} rx={RX_OUTER} ry={RY_OUTER} className="fill-none stroke-border" strokeDasharray="2 4" />

      {/* Spokes: you → details */}
      {IDENTIFIERS.map((id, i) => {
        const p = onCircle(id.angle, R_INNER);
        return (
          <line
            key={`s-${id.key}`}
            x1={CX}
            y1={CY}
            x2={p.x}
            y2={p.y}
            pathLength={1}
            className={cn(s.spoke, 'stroke-control/60')}
            strokeWidth="1"
            style={delay(40 * i)}
          />
        );
      })}

      {/* Spokes: details → sources */}
      {IDENTIFIERS.flatMap((id, i) => {
        const a = onCircle(id.angle, R_INNER);
        return id.sources.map((src, j) => {
          const b = onEllipse(src.angle);
          return (
            <line
              key={`o-${id.key}-${src.label}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              pathLength={1}
              className={cn(s.spoke, 'stroke-control/40')}
              strokeWidth="1"
              style={delay(300 + (i * 2 + j) * 28)}
            />
          );
        });
      })}

      {/* Sources */}
      {IDENTIFIERS.flatMap((id) =>
        id.sources.map((src) => {
          const k = outerIndex++;
          const p = onEllipse(src.angle);
          const cos = Math.cos(rad(src.angle));
          const sin = Math.sin(rad(src.angle));
          const anchor = cos > 0.3 ? 'start' : cos < -0.3 ? 'end' : 'middle';
          const lx = anchor === 'start' ? p.x + 13 : anchor === 'end' ? p.x - 13 : p.x;
          const ly = anchor === 'middle' ? (sin < 0 ? p.y - 14 : p.y + 23) : p.y + 4.5;
          const d = 470 + k * 28;
          return (
            <g key={`n-${src.label}`}>
              <g transform={`translate(${p.x} ${p.y})`}>
                <circle r="10" className="fill-surface-1" />
                {src.resolves ? (
                  <>
                    <g className={s.swapOut}>
                      <g className={s.node} style={delay(d)}>
                        <Glyph level={src.level} />
                      </g>
                    </g>
                    <g className={s.swapIn}>
                      <Glyph level="resolved" />
                    </g>
                  </>
                ) : (
                  <g className={s.node} style={delay(d)}>
                    <Glyph level={src.level} />
                  </g>
                )}
              </g>
              <text
                x={lx}
                y={ly}
                textAnchor={anchor}
                className={cn(
                  s.label,
                  'text-[13px] max-sm:text-[15px]',
                  src.resolves ? 'fill-foreground font-medium' : 'fill-muted-foreground',
                )}
                style={delay(d + 40)}
              >
                {src.label}
              </text>
            </g>
          );
        }),
      )}

      {/* Details you gave us */}
      {IDENTIFIERS.map((id, i) => {
        const p = onCircle(id.angle, R_INNER);
        return (
          <g key={`i-${id.key}`} transform={`translate(${p.x} ${p.y})`}>
            <g className={s.node} style={delay(120 + 40 * i)}>
              <circle r="25" className="fill-surface-2 stroke-control/70" strokeWidth="1" />
              <text y="4" textAnchor="middle" className="fill-foreground text-[11.5px] font-medium max-sm:text-[12.5px]">
                {id.label}
              </text>
            </g>
          </g>
        );
      })}

      {/* You */}
      <g transform={`translate(${CX} ${CY})`}>
        <g className={s.node}>
          <circle r="31" className="fill-primary" />
          <text y="5" textAnchor="middle" className="fill-primary-foreground font-semibold" style={{ fontSize: 14 }}>
            You
          </text>
        </g>
      </g>
    </svg>
  );
}

const LEGEND: Array<{ level: Exclude<Level, 'resolved'>; label: string }> = [
  { level: 'critical', label: 'Critical' },
  { level: 'high', label: 'High' },
  { level: 'medium', label: 'Medium' },
  { level: 'low', label: 'Low' },
];

export function FootprintHero({ className }: { className?: string }) {
  return (
    <figure className={cn('min-w-0 overflow-hidden rounded-xl border border-border bg-surface-1', className)}>
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-13 font-medium text-foreground">Footprint</span>
          <span className="truncate text-xs text-subtle-foreground">Example data, fictional person</span>
        </div>
        <ul className="hidden items-center gap-3 sm:flex" aria-label="Risk legend">
          {LEGEND.map((l) => (
            <li key={l.level} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <svg width="12" height="12" viewBox="-7 -7 14 14" aria-hidden>
                <Glyph level={l.level} />
              </svg>
              {l.label}
            </li>
          ))}
        </ul>
      </div>

      <div className="px-2 pt-3 sm:px-4">
        <FootprintMap />
      </div>

      {/* The finding that resolves */}
      <div className="border-t border-border px-4 py-3">
        <div className={cn(s.rise, 'flex flex-wrap items-start justify-between gap-x-4 gap-y-2 sm:flex-nowrap')} style={delay(560)}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">People-search listing</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Very likely you: name, city and phone match. Removal requested 4 Nov.
            </p>
          </div>
          <div className="grid shrink-0 justify-items-start sm:justify-items-end sm:text-right">
            <div className={cn(s.swapOut, 'col-start-1 row-start-1')} aria-hidden>
              <StatusPill status="awaiting_response" />
              <p className="mt-0.5 font-mono text-xs text-subtle-foreground">day 12 of 45</p>
            </div>
            <div className={cn(s.swapIn, 'col-start-1 row-start-1')}>
              <StatusPill status="verified_gone" />
              <p className="mt-0.5 font-mono text-xs text-subtle-foreground">re-checked 21 Nov</p>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}
