'use client';

import * as React from 'react';
import { motion, useReducedMotion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { cn } from '../lib/utils';

/**
 * Premium, on-brand hero backdrop (light + teal — privacy/security, not a dark rave):
 *  - A slow-shifting aurora / mesh-gradient wash (teal + cool slate) over the canvas.
 *  - A faint grid, radially masked so it fades at the edges.
 *  - A few translucent teal-tinted "glass" shapes that drift and rotate gently.
 *  - An interactive radial glow (soft teal spotlight) that eases toward the cursor.
 *
 * Tokens only for colour (`hsl(var(--primary))`, `--border`); low-alpha decorative
 * rgba/hsl is used for the soft washes. Honors `prefers-reduced-motion`: the aurora
 * stops shifting, shapes stop drifting, and the spotlight parks in the centre.
 *
 * Drop this inside a `relative isolate overflow-hidden` parent. It is purely
 * decorative: `aria-hidden`, `pointer-events-none`, and clipped by the parent.
 */
export function AuroraBackground({ className }: { className?: string }) {
  const reduce = useReducedMotion() ?? false;
  const rootRef = React.useRef<HTMLDivElement>(null);

  // Cursor position as 0..1 within the backdrop; defaults to centre.
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  // Spring-smoothed so the spotlight glides rather than snaps.
  const sx = useSpring(px, { stiffness: 90, damping: 24, mass: 0.6 });
  const sy = useSpring(py, { stiffness: 90, damping: 24, mass: 0.6 });
  const left = useTransform(sx, (v) => `${v * 100}%`);
  const top = useTransform(sy, (v) => `${v * 100}%`);

  React.useEffect(() => {
    if (reduce) return;
    const el = rootRef.current;
    if (!el) return;

    function handleMove(node: HTMLDivElement, e: PointerEvent) {
      const r = node.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      px.set(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
      py.set(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
    }

    const onMove = (e: PointerEvent) => handleMove(el, e);
    const onLeave = () => {
      px.set(0.5);
      py.set(0.5);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [reduce, px, py]);

  return (
    <div
      ref={rootRef}
      aria-hidden
      className={cn('pointer-events-none absolute inset-0 -z-10 overflow-hidden', className)}
    >
      {/* Base aurora / mesh wash — multiple soft radial teal + slate lobes that slowly
          breathe and slide. Sits at the very back. */}
      <motion.div
        className="absolute inset-[-25%] blur-3xl"
        style={{
          background:
            'radial-gradient(38% 42% at 22% 28%, hsl(var(--primary) / 0.18), transparent 70%),' +
            'radial-gradient(34% 40% at 80% 18%, hsl(215 55% 55% / 0.16), transparent 72%),' +
            'radial-gradient(42% 46% at 62% 78%, hsl(var(--primary) / 0.12), transparent 70%),' +
            'radial-gradient(30% 34% at 12% 82%, hsl(190 60% 50% / 0.10), transparent 72%)',
        }}
        animate={
          reduce
            ? undefined
            : {
                scale: [1, 1.08, 1],
                x: ['0%', '3%', '0%'],
                y: ['0%', '-2%', '0%'],
                rotate: [0, 4, 0],
              }
        }
        transition={{ duration: 26, repeat: Infinity, ease: 'easeInOut' }}
      />

      {/* A counter-drifting cool-slate lobe for depth and colour variety. */}
      <motion.div
        className="absolute inset-[-25%] blur-3xl"
        style={{
          background:
            'radial-gradient(36% 40% at 70% 40%, hsl(225 50% 56% / 0.12), transparent 72%),' +
            'radial-gradient(30% 34% at 30% 60%, hsl(var(--primary) / 0.10), transparent 72%)',
        }}
        animate={reduce ? undefined : { scale: [1.06, 1, 1.06], x: ['0%', '-3%', '0%'], y: ['0%', '3%', '0%'] }}
        transition={{ duration: 32, repeat: Infinity, ease: 'easeInOut' }}
      />

      {/* Faint grid, radially masked to fade at the edges. */}
      <div
        className={cn(
          'absolute inset-0 opacity-70',
          'bg-[linear-gradient(to_right,hsl(var(--border))_1px,transparent_1px),linear-gradient(to_bottom,hsl(var(--border))_1px,transparent_1px)]',
          'bg-[size:46px_46px]',
          '[mask-image:radial-gradient(ellipse_64%_62%_at_50%_34%,#000_50%,transparent_100%)]',
        )}
      />

      {/* Drifting translucent "glass" shapes — teal-tinted, blurred, gently rotating. */}
      <GlassShape
        still={reduce}
        className="left-[6%] top-[14%] h-44 w-44 rounded-[2rem]"
        drift={{ y: [0, -26, 0], x: [0, 14, 0], rotate: [0, 12, 0] }}
        duration={18}
      />
      <GlassShape
        still={reduce}
        className="right-[8%] top-[10%] h-28 w-28 rounded-full"
        drift={{ y: [0, 22, 0], x: [0, -16, 0], rotate: [0, -16, 0] }}
        duration={22}
      />
      <GlassShape
        still={reduce}
        className="left-[42%] top-[58%] h-36 w-36 rounded-[1.75rem]"
        drift={{ y: [0, 18, 0], x: [0, -12, 0], rotate: [0, 10, 0] }}
        duration={26}
      />
      <GlassShape
        still={reduce}
        className="right-[24%] top-[46%] h-20 w-20 rounded-2xl"
        drift={{ y: [0, -18, 0], x: [0, 10, 0], rotate: [0, -10, 0] }}
        duration={20}
      />

      {/* Interactive teal spotlight that eases toward the cursor. */}
      <motion.div
        className="absolute h-[42rem] w-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
        style={{
          left,
          top,
          background: 'radial-gradient(circle, hsl(var(--primary) / 0.16), transparent 62%)',
        }}
      />
    </div>
  );
}

/** A single frosted glass shape: token-tinted teal, blurred, with a soft inner highlight. */
function GlassShape({
  className,
  drift,
  duration,
  still,
}: {
  className: string;
  drift: { x: number[]; y: number[]; rotate: number[] };
  duration: number;
  still: boolean;
}) {
  return (
    <motion.div
      className={cn(
        'absolute border border-white/40 backdrop-blur-md',
        'bg-gradient-to-br from-white/50 to-[hsl(var(--primary)/0.08)]',
        'shadow-[inset_0_1px_0_0_hsl(0_0%_100%/0.6),0_18px_50px_-22px_hsl(var(--primary)/0.5)]',
        className,
      )}
      animate={still ? undefined : drift}
      transition={{ duration, repeat: Infinity, ease: 'easeInOut' }}
    />
  );
}
