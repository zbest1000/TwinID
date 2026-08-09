'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

type LiquidSize = 'md' | 'lg';

/**
 * Liquid-glass sizing. Mirrors the dense system Button (h-9 px-4 md, h-11 px-6 lg)
 * but a touch taller/roomier since this is the marketing primary CTA.
 */
const sizes: Record<LiquidSize, string> = {
  md: 'h-9 px-4 text-sm',
  lg: 'h-11 px-6 text-sm sm:text-base',
};

/**
 * Liquid-glass surface, built from tokens only:
 *  - An opaque-enough teal base (bg-primary/90) so white text keeps AA contrast —
 *    we deliberately do NOT go more translucent than /90 on the base.
 *  - A lighter top→bottom gradient sheen (before:) for the "glass" curvature.
 *  - backdrop-blur for the frosted look against the page.
 *  - A 1px inner highlight + faint outer ring via inset/ring tokens.
 *  - A soft outer teal glow (blurred shadow) using hsl(var(--primary)).
 *  - A diagonal specular highlight (the `.liquid-sheen` span) that sweeps on hover.
 *
 * The sweep animation is driven by a group-hover transform; under
 * prefers-reduced-motion it is suppressed and only the color/glow intensifies.
 */
const base = cn(
  'group/liquid relative isolate inline-flex cursor-pointer select-none items-center justify-center gap-2',
  'overflow-hidden whitespace-nowrap rounded-md font-medium',
  'text-primary-foreground',
  // Opaque-enough teal core (keeps white label legible) + frosted blur.
  'bg-primary/90 supports-[backdrop-filter]:bg-primary/85 backdrop-blur-md',
  // Glass sheen: lighter at the top, fading down. Sits above the base, below content.
  'before:pointer-events-none before:absolute before:inset-0 before:-z-[1] before:rounded-md',
  'before:bg-gradient-to-b before:from-white/30 before:via-white/5 before:to-transparent',
  // 1px inner highlight (top) + thin token-tinted border, drawn with inset shadows.
  'shadow-[inset_0_1px_0_0_hsl(0_0%_100%/0.35),inset_0_0_0_1px_hsl(0_0%_100%/0.12),0_8px_24px_-8px_hsl(var(--primary)/0.55)]',
  // Hover: deepen the teal + intensify the outer glow.
  'transition-[box-shadow,background-color,transform] duration-300 ease-out',
  'hover:bg-primary/95 hover:shadow-[inset_0_1px_0_0_hsl(0_0%_100%/0.45),inset_0_0_0_1px_hsl(0_0%_100%/0.18),0_12px_34px_-8px_hsl(var(--primary)/0.7)]',
  'active:translate-y-px',
  // Accessible focus ring on the teal token.
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
  // Disabled.
  'disabled:pointer-events-none disabled:opacity-50',
);

/**
 * Shared classes so a <Link> can render the liquid-glass surface without nesting
 * an <a> inside a <button>. Add the sheen markup separately when using on a Link
 * (see usage example), or just use the classes for a clean static glass look.
 */
export function liquidButtonClasses(size: LiquidSize = 'md', className?: string) {
  return cn(base, sizes[size], className);
}

/** Diagonal specular highlight that sweeps across on hover (motion-safe only). */
function LiquidSheen() {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-y-0 -z-[1] w-1/2 -skew-x-12',
        '-left-3/4 bg-gradient-to-r from-transparent via-white/40 to-transparent',
        'opacity-0 blur-[2px]',
        // Motion-safe sweep: glide left→right and brighten on hover.
        'motion-safe:transition-[left,opacity] motion-safe:duration-[700ms] motion-safe:ease-out',
        'motion-safe:group-hover/liquid:left-[120%] motion-safe:group-hover/liquid:opacity-100',
      )}
    />
  );
}

export interface LiquidButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: LiquidSize;
}

export const LiquidButton = React.forwardRef<HTMLButtonElement, LiquidButtonProps>(
  ({ className, size = 'md', children, ...props }, ref) => (
    <button ref={ref} className={liquidButtonClasses(size, className)} {...props}>
      <LiquidSheen />
      {children}
    </button>
  ),
);
LiquidButton.displayName = 'LiquidButton';
