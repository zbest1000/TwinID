'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import { buttonClasses } from './ui/button';
import { liquidButtonClasses } from './ui/liquid-button';
import { sampleSilhouette, type SamplePoint } from '../lib/twin-silhouette';
import { cn } from '../lib/utils';

/**
 * "Your data builds a digital you." A dark scroll-stage where scattered data
 * particles coalesce into a glowing head-and-shoulders profile as you scroll,
 * react to the cursor, then dissolve into the light page below.
 *
 * One spring-smoothed scroll-progress value (0→1) choreographs the whole story,
 * so scrolling back up disperses the figure for free. Reuses the canvas-particle
 * approach from particle-text.tsx (DPR clamp, offscreen sampling, reduced-motion
 * + sr-only fallback) generalised from a wordmark to a silhouette.
 */

interface Particle {
  sx: number; // scatter origin
  sy: number;
  tx: number; // silhouette target
  ty: number;
  edge: boolean;
  delay: number; // 0..0.35 — staggers the assembly so it builds organically
  seed: number; // phase for idle drift
}

/**
 * Faint PII chips floating in the gap between the copy (left) and the forming
 * face (right). They dissolve as the figure assembles. Positions deliberately
 * avoid the headline/CTA column on the left.
 */
const FRAGMENTS: { label: string; top: string; left: string }[] = [
  { label: 'name@email.com', top: '13%', left: '31%' },
  { label: 'SSN ***-**-1234', top: '12%', left: '63%' },
  { label: '(415) ***-**42', top: '27%', left: '55%' },
  { label: '14 broker listings', top: '45%', left: '60%' },
  { label: '147 Elm St · 2014–2019', top: '64%', left: '39%' },
  { label: 'breach · 2021', top: '80%', left: '55%' },
];

const DESKTOP = { gap: 6, max: 3600 };
const MOBILE = { gap: 8, max: 1500 };
// Desktop: face sits center-right beside the copy. Mobile: face sits upper-centre
// above bottom-aligned copy (they'd collide if overlaid).
const FACE_BOX_DESKTOP = { x: 0.32, y: 0.1, w: 0.62, h: 0.74 };
const FACE_BOX_MOBILE = { x: 0.14, y: 0.04, w: 0.72, h: 0.46 };

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

export function DigitalTwinHero() {
  const reduce = useReducedMotion() ?? false;
  const sectionRef = React.useRef<HTMLDivElement>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  // Scroll progress over the tall wrapper, spring-smoothed (the #1 premium tell).
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 30, mass: 0.4 });

  // Pointer (-1..1), spring-smoothed, drives field + chip parallax.
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const px = useSpring(pointerX, { stiffness: 80, damping: 20, mass: 0.5 });
  const py = useSpring(pointerY, { stiffness: 80, damping: 20, mass: 0.5 });
  const fieldX = useTransform(px, [-1, 1], [20, -20]);
  const fieldY = useTransform(py, [-1, 1], [14, -14]);
  const chipX = useTransform(px, [-1, 1], [40, -40]);
  const chipY = useTransform(py, [-1, 1], [28, -28]);

  // Copy choreography.
  const introOpacity = useTransform(progress, [0, 0.3], [1, 0]);
  const payoffOpacity = useTransform(progress, [0.55, 0.85], [0, 1]);
  const fragmentsOpacity = useTransform(progress, [0, 0.35], [1, 0]);
  const seamOpacity = useTransform(progress, [0.6, 0.95], [0, 1]);

  React.useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Non-null aliases (declared types) so the nested rAF/observer closures
    // don't need control-flow re-narrowing.
    const stageEl: HTMLDivElement = stage;
    const canvasEl: HTMLCanvasElement = canvas;
    const ctx2d: CanvasRenderingContext2D = ctx;

    // Cursor in canvas px + active flag (for the parting/repel effect).
    const pointer = { x: -9999, y: -9999, active: false };
    let particles: Particle[] = [];
    let raf = 0;
    let running = false;

    function build() {
      const c = canvasEl;
      const context = ctx2d;
      const w = stageEl.clientWidth;
      const h = stageEl.clientHeight;
      if (w === 0 || h === 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = w * dpr;
      c.height = h * dpr;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isMobile = window.innerWidth < 768;
      const tier = isMobile ? MOBILE : DESKTOP;
      const box = isMobile ? FACE_BOX_MOBILE : FACE_BOX_DESKTOP;
      let pts: SamplePoint[] = sampleSilhouette({ width: w, height: h, gap: tier.gap, box });
      if (pts.length > tier.max) {
        // Even thin-out to the cap (keeps the shape; avoids a dense AI-rave swarm).
        const stride = pts.length / tier.max;
        const thinned: SamplePoint[] = [];
        for (let i = 0; i < pts.length; i += stride) {
          const p = pts[Math.floor(i)];
          if (p) thinned.push(p);
        }
        pts = thinned;
      }

      particles = pts.map((p) => ({
        sx: Math.random() * w,
        sy: Math.random() * h,
        tx: p.x,
        ty: p.y,
        edge: p.edge,
        delay: Math.random() * 0.35,
        seed: Math.random() * Math.PI * 2,
      }));

      if (reduce) drawFrame(1, 0); // paint the assembled payoff once
    }

    function drawFrame(t: number, time: number) {
      const context = ctx2d;
      const w = stageEl.clientWidth;
      const h = stageEl.clientHeight;
      context.clearRect(0, 0, w, h);

      const ignite = clamp01((t - 0.8) / 0.2);

      for (const p of particles) {
        const span = Math.max(0.001, 0.78 - p.delay);
        const e = easeOut(clamp01((t - p.delay) / span));

        let x = p.sx + (p.tx - p.sx) * e;
        let y = p.sy + (p.ty - p.sy) * e;

        // Idle drift while scattered; fades out as the particle locks in.
        if (!reduce) {
          const drift = (1 - e) * 6;
          x += Math.sin(time * 0.0006 + p.seed) * drift;
          y += Math.cos(time * 0.0005 + p.seed * 1.3) * drift;

          // Cursor parts nearby particles, then they heal back.
          if (pointer.active) {
            const dx = x - pointer.x;
            const dy = y - pointer.y;
            const d2 = dx * dx + dy * dy;
            const R = 90;
            if (d2 < R * R && d2 > 0.01) {
              const d = Math.sqrt(d2);
              const force = (1 - d / R) * 26;
              x += (dx / d) * force;
              y += (dy / d) * force;
            }
          }
        }

        const isTeal = p.edge && ignite > 0;
        if (isTeal) {
          // Additive teal glow only at the boundary, only at ignition — on a dark
          // canvas this reads premium (it would be gray mud on white).
          context.globalCompositeOperation = 'lighter';
          context.globalAlpha = 0.28 * ignite;
          context.fillStyle = 'rgb(60, 220, 205)';
          context.fillRect(x - 4, y - 4, 9, 9);
          context.globalCompositeOperation = 'source-over';
          context.globalAlpha = 0.65 + 0.35 * ignite;
          context.fillStyle = 'rgb(130, 240, 226)';
          context.fillRect(x - 0.9, y - 0.9, 2, 2);
        } else {
          context.globalAlpha = 0.26 + 0.62 * e;
          context.fillStyle = 'rgb(206, 214, 228)';
          context.fillRect(x - 0.8, y - 0.8, 1.7, 1.7);
        }
      }
      context.globalAlpha = 1;
    }

    function loop(time: number) {
      drawFrame(clamp01(progress.get()), time);
      raf = requestAnimationFrame(loop);
    }

    function start() {
      if (running || reduce) return;
      running = true;
      raf = requestAnimationFrame(loop);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
    }

    function onPointerMove(e: PointerEvent) {
      const r = stageEl.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.active = true;
      pointerX.set(((e.clientX - r.left) / r.width) * 2 - 1);
      pointerY.set(((e.clientY - r.top) / r.height) * 2 - 1);
    }
    function onPointerLeave() {
      pointer.active = false;
      pointerX.set(0);
      pointerY.set(0);
    }
    function onVisibility() {
      if (document.hidden) stop();
      else start();
    }

    build();
    start();

    const ro = new ResizeObserver(() => build());
    ro.observe(stageEl);
    // Pause the loop when the hero scrolls out of view.
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) start();
        else stop();
      },
      { threshold: 0 },
    );
    io.observe(sectionRef.current ?? stageEl);

    stageEl.addEventListener('pointermove', onPointerMove);
    stageEl.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      stageEl.removeEventListener('pointermove', onPointerMove);
      stageEl.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reduce, progress, pointerX, pointerY]);

  return (
    <section
      id="twin-hero"
      ref={sectionRef}
      className="relative h-[180vh] bg-[hsl(240_9%_7%)] text-white"
    >
      <div ref={stageRef} className="sticky top-0 h-screen w-full overflow-hidden">
        {/* Dark base: a soft teal vignette toward the face + a faint masked grid. */}
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(60% 60% at 64% 42%, hsl(174 60% 30% / 0.16), transparent 70%),' +
              'radial-gradient(80% 70% at 50% 120%, hsl(240 9% 4% / 0.9), transparent 70%)',
          }}
        />
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.06] [mask-image:radial-gradient(ellipse_70%_60%_at_60%_40%,#000_40%,transparent_100%)] bg-[linear-gradient(to_right,#fff_1px,transparent_1px),linear-gradient(to_bottom,#fff_1px,transparent_1px)] bg-[size:48px_48px]"
        />

        {/* Particle field (parallax to the cursor). */}
        <motion.div style={{ x: fieldX, y: fieldY }} className="absolute inset-0">
          <canvas ref={canvasRef} aria-hidden className="block h-full w-full" />
        </motion.div>

        {/* Floating PII fragments — the chaos that becomes "you". */}
        <motion.div
          aria-hidden
          style={{ opacity: fragmentsOpacity, x: chipX, y: chipY }}
          className="absolute inset-0 hidden sm:block"
        >
          {FRAGMENTS.map((f) => (
            <span
              key={f.label}
              className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-xs text-white/45 backdrop-blur-sm"
              style={{ top: f.top, left: f.left }}
            >
              {f.label}
            </span>
          ))}
        </motion.div>

        {/* Copy overlay. */}
        <div className="relative z-10 mx-auto flex h-full max-w-7xl items-end px-6 pb-20 sm:items-center sm:pb-0">
          <div className="max-w-xl">
            <motion.p
              style={{ opacity: introOpacity }}
              className="text-xs font-semibold uppercase tracking-[0.2em] text-[hsl(174_60%_62%)]"
            >
              Your data is scattered across the web
            </motion.p>

            <h1 className="mt-4 text-balance text-3xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
              <span className="bg-gradient-to-br from-white via-white to-white/55 bg-clip-text text-transparent">
                Your information is already out there.
              </span>{' '}
              <span className="text-[hsl(174_70%_62%)]">Take back control.</span>
            </h1>

            {/* Crossfade: the "scattered" line gives way to the "this is you" line. */}
            <div className="relative mt-6 min-h-[4.5rem] max-w-lg">
              <motion.p
                style={{ opacity: introOpacity }}
                className="absolute inset-0 text-lg leading-relaxed text-white/65"
              >
                Old addresses. Breached logins. Broker listings — pieces of you, scattered everywhere.
              </motion.p>
              <motion.p
                style={{ opacity: payoffOpacity }}
                className="absolute inset-0 text-lg leading-relaxed text-white/80"
              >
                This is your digital twin — every exposure, in one place. Now let&rsquo;s get it back
                under your control.
              </motion.p>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/register" className={liquidButtonClasses('lg')}>
                Start your scan →
              </Link>
              <Link
                href="/login"
                className={buttonClasses(
                  'outline',
                  'lg',
                  'border-white/25 bg-transparent text-white hover:bg-white/10',
                )}
              >
                Explore the live demo
              </Link>
            </div>

            <p className="mt-4 text-sm text-white/45">
              No credit card to look · Consent-gated · We never sell your data
            </p>
          </div>
        </div>

        {/* Dark → light seam: the stage dissolves into the near-white page below. */}
        <motion.div
          aria-hidden
          style={{ opacity: seamOpacity }}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-b from-transparent to-background"
        />

        {/* Scroll cue (fades as the story starts). */}
        <motion.div
          aria-hidden
          style={{ opacity: introOpacity }}
          className="absolute bottom-7 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-[0.25em] text-white/35"
        >
          Scroll
        </motion.div>

        <p className="sr-only">
          An animation: scattered fragments of personal data — emails, phone numbers, old addresses,
          breach records and data-broker listings — drift across the screen and gradually assemble
          into a glowing profile of a person, your digital twin. TwinID finds every place your
          information is exposed and helps you take it back.
        </p>
      </div>
    </section>
  );
}
