'use client';

import * as React from 'react';
import { cn } from '../lib/utils';

interface Particle {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  c: string;
}

/**
 * Renders `text` as canvas particles that fly in and assemble into the word, then
 * gently shimmer. Colours come from the design tokens. Accessible (sr-only text)
 * and reduced-motion safe.
 */
export function ParticleText({ text, className }: { text: string; className?: string }) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const el = wrapRef.current;
    const cv = canvasRef.current;
    if (!el || !cv) return;
    const c2d = cv.getContext('2d');
    if (!c2d) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = getComputedStyle(document.documentElement);
    const teal = `hsl(${root.getPropertyValue('--primary').trim()})`;
    const ink = `hsl(${root.getPropertyValue('--foreground').trim()})`;
    const fontFamily = getComputedStyle(el).fontFamily || 'system-ui, sans-serif';

    let raf = 0;
    let particles: Particle[] = [];

    function build(elem: HTMLDivElement, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
      const w = elem.clientWidth;
      const h = elem.clientHeight || 80;
      if (w === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (!octx) return;
      const fontSize = Math.min(h * 0.82, (w / Math.max(1, text.length)) * 1.5);
      octx.fillStyle = '#fff';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.font = `800 ${fontSize}px ${fontFamily}`;
      octx.fillText(text, w / 2, h / 2);

      const data = octx.getImageData(0, 0, w, h).data;
      const gap = Math.max(3, Math.round(fontSize / 26));
      const next: Particle[] = [];
      for (let y = 0; y < h; y += gap) {
        for (let x = 0; x < w; x += gap) {
          if ((data[(y * w + x) * 4 + 3] ?? 0) > 128) {
            next.push({
              x: reduce ? x : Math.random() * w,
              y: reduce ? y : Math.random() * h,
              tx: x,
              ty: y,
              vx: 0,
              vy: 0,
              c: next.length % 5 === 0 ? ink : teal,
            });
          }
        }
      }
      particles = next;
    }

    function frame(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      ctx.clearRect(0, 0, w, h);
      for (const p of particles) {
        if (!reduce) {
          p.vx += (p.tx - p.x) * 0.022;
          p.vy += (p.ty - p.y) * 0.022;
          p.vx *= 0.82;
          p.vy *= 0.82;
          p.x += p.vx + (Math.random() - 0.5) * 0.35;
          p.y += p.vy + (Math.random() - 0.5) * 0.35;
        }
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, 1.7, 1.7);
      }
      raf = requestAnimationFrame(() => frame(canvas, ctx));
    }

    build(el, cv, c2d);
    frame(cv, c2d);
    const ro = new ResizeObserver(() => build(el, cv, c2d));
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [text]);

  return (
    <div ref={wrapRef} className={cn('relative font-bold', className)}>
      <span className="sr-only">{text}</span>
      <canvas ref={canvasRef} aria-hidden className="block h-full w-full" />
    </div>
  );
}
