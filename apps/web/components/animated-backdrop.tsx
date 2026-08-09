'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/utils';

type Intensity = 'subtle' | 'bold';

/** Per-intensity tuning. Tokens only (plus one documented slate hsl-alpha). */
const TUNING: Record<
  Intensity,
  { blobs: { className: string; drift: number[] }[]; gridOpacity: string; pathOpacity: number }
> = {
  subtle: {
    gridOpacity: 'opacity-60',
    pathOpacity: 0.14,
    blobs: [
      { className: '-left-24 top-[-12%] h-72 w-72 bg-primary/15', drift: [0, 22, 0] },
      { className: 'right-[-8%] top-[16%] h-64 w-64 bg-[hsl(215_50%_55%/0.12)]', drift: [0, -18, 0] },
      { className: 'bottom-[-22%] left-[36%] h-64 w-64 bg-primary/[0.08]', drift: [0, 16, 0] },
    ],
  },
  bold: {
    gridOpacity: 'opacity-70',
    pathOpacity: 0.18,
    blobs: [
      { className: '-left-24 top-[-10%] h-80 w-80 bg-primary/20', drift: [0, 26, 0] },
      { className: 'right-[-8%] top-[18%] h-72 w-72 bg-[hsl(215_50%_55%/0.16)]', drift: [0, -22, 0] },
      { className: 'bottom-[-20%] left-[35%] h-72 w-72 bg-primary/10', drift: [0, 18, 0] },
    ],
  },
};

/** Flowing "identity-graph" connection paths — the TwinID brand motif. */
const PATHS = [
  'M-50 120 C 220 60, 480 220, 760 120 S 1200 60, 1500 160',
  'M-50 280 C 260 200, 520 360, 820 260 S 1240 200, 1520 300',
];

/** Floating teal/slate glow blob (gently drifts; static under reduced-motion). */
function Blob({ className, drift, still }: { className: string; drift: number[]; still: boolean }) {
  return (
    <motion.div
      aria-hidden
      className={cn('pointer-events-none absolute rounded-full blur-3xl', className)}
      animate={still ? undefined : { y: drift, x: drift.map((d) => d * 0.6) }}
      transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
    />
  );
}

/**
 * Self-contained animated backdrop: masked grid + drifting teal/slate glow blobs +
 * faint flowing identity-graph paths. Place inside a `relative isolate overflow-hidden`
 * parent. Honors `prefers-reduced-motion` (renders static).
 */
export function AnimatedBackdrop({
  className,
  intensity = 'subtle',
}: {
  className?: string;
  intensity?: Intensity;
}) {
  const reduce = useReducedMotion() ?? false;
  const { blobs, gridOpacity, pathOpacity } = TUNING[intensity];

  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0 -z-10 overflow-hidden', className)}>
      {/* Subtle grid, masked to fade out at the edges */}
      <div
        className={cn(
          'absolute inset-0 bg-[linear-gradient(to_right,hsl(var(--border))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--border))_1px,transparent_1px)] bg-[size:44px_44px]',
          '[mask-image:radial-gradient(ellipse_62%_60%_at_50%_36%,#000_55%,transparent_100%)]',
          gridOpacity,
        )}
      />

      {/* Floating teal/slate glow blobs */}
      {blobs.map((blob, i) => (
        <Blob key={i} className={blob.className} drift={blob.drift} still={reduce} />
      ))}

      {/* Flowing "identity graph" connection lines — the brand motif, very subtle */}
      <svg className="absolute inset-0 h-full w-full opacity-50" preserveAspectRatio="none">
        {PATHS.map((d, i) => (
          <motion.path
            key={i}
            d={d}
            fill="none"
            stroke="hsl(var(--primary))"
            strokeOpacity={pathOpacity}
            strokeWidth={1.2}
            initial={reduce ? false : { pathLength: 0, opacity: 0 }}
            animate={reduce ? undefined : { pathLength: 1, opacity: 1 }}
            transition={{ duration: 2.4, delay: 0.3 + i * 0.4, ease: 'easeInOut' }}
          />
        ))}
      </svg>
    </div>
  );
}
