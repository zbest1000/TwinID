'use client';

import * as React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils';

interface Item {
  n: string;
  title: string;
  body: string;
}

/**
 * The product "journey" as a radial orbital timeline on md+ (nodes on an orbit ring
 * around a central hub, auto-cycling active node + detail card) and a clean vertical
 * stepped list on mobile. Reduced-motion safe.
 */
export function OrbitalTimeline({ items }: { items: Item[] }) {
  const reduce = useReducedMotion() ?? false;
  const [active, setActive] = React.useState(0);

  React.useEffect(() => {
    if (reduce || items.length === 0) return;
    const t = setInterval(() => setActive((a) => (a + 1) % items.length), 3500);
    return () => clearInterval(t);
  }, [items.length, reduce]);

  const R = 38;
  const pos = (i: number) => {
    const angle = (i / Math.max(1, items.length)) * Math.PI * 2 - Math.PI / 2;
    return { x: 50 + Math.cos(angle) * R, y: 50 + Math.sin(angle) * R };
  };
  const current = items[active];

  return (
    <>
      {/* Mobile: vertical stepped list */}
      <ol className="md:hidden">
        {items.map((s, i) => (
          <li key={s.n} className="relative flex gap-3 pb-6 last:pb-0">
            {i < items.length - 1 && (
              <span aria-hidden className="absolute left-[13px] top-8 h-[calc(100%-16px)] w-px bg-border" />
            )}
            <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-primary bg-primary-soft font-mono text-xs font-bold text-primary">
              {s.n}
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      {/* Desktop: orbital */}
      <div className="hidden md:grid md:grid-cols-[1fr_minmax(0,440px)] md:items-center md:gap-10">
        <div className="relative mx-auto aspect-square w-full max-w-[480px]">
          <motion.div
            aria-hidden
            className="absolute inset-[12%] rounded-full border border-dashed border-border"
            animate={reduce ? undefined : { rotate: 360 }}
            transition={{ duration: 70, repeat: Infinity, ease: 'linear' }}
          />
          <svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            {items.map((s, i) => {
              const p = pos(i);
              return <line key={s.n} x1={50} y1={50} x2={p.x} y2={p.y} stroke="hsl(var(--border))" strokeWidth={0.4} />;
            })}
          </svg>
          <div className="absolute left-1/2 top-1/2 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border border-border bg-card text-center shadow-sm">
            <span className="text-sm font-semibold">TwinID</span>
            <span className="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">your journey</span>
          </div>
          {items.map((s, i) => {
            const p = pos(i);
            const isActive = i === active;
            return (
              <button
                key={s.n}
                type="button"
                onClick={() => setActive(i)}
                onMouseEnter={() => setActive(i)}
                aria-pressed={isActive}
                aria-label={`Step ${s.n}: ${s.title}`}
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
              >
                <span
                  className={cn(
                    'flex h-12 w-12 items-center justify-center rounded-full border font-mono text-sm font-bold transition-colors',
                    isActive
                      ? 'border-primary bg-primary text-primary-foreground shadow-[0_0_0_5px_hsl(var(--primary)/0.16)]'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground',
                  )}
                >
                  {s.n}
                </span>
              </button>
            );
          })}
        </div>

        <div className="min-w-0">
          {current && (
            <motion.div
              key={active}
              initial={reduce ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-primary">{current.n}</span>
                <h3 className="text-2xl font-semibold tracking-tight">{current.title}</h3>
              </div>
              <p className="mt-3 max-w-md text-base leading-relaxed text-muted-foreground">{current.body}</p>
              <div className="mt-5 flex gap-1.5">
                {items.map((s, i) => (
                  <span
                    key={s.n}
                    aria-hidden
                    className={cn('h-1 rounded-full transition-all', i === active ? 'w-7 bg-primary' : 'w-3.5 bg-border')}
                  />
                ))}
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </>
  );
}
