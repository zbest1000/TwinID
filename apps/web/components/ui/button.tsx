import * as React from 'react';
import { cn } from '../../lib/utils';

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
type Size = 'sm' | 'md' | 'lg';

// primary = the ONE accent action per view. Everything else is outline/ghost.
const variants: Record<Variant, string> = {
  primary: 'bg-primary text-primary-foreground hover:brightness-110',
  secondary: 'bg-surface-3 text-foreground hover:bg-surface-3/70',
  outline: 'border border-control bg-transparent text-foreground hover:bg-surface-2',
  ghost: 'text-foreground hover:bg-surface-2',
  destructive: 'bg-destructive text-destructive-foreground hover:brightness-110',
  link: 'h-auto min-h-0 px-0 text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current',
};

const sizes: Record<Size, string> = {
  sm: 'h-7 px-2.5 text-13',
  md: 'h-8 px-3 text-sm',
  lg: 'h-10 px-4 text-sm',
};

// 44px minimum on touch devices (WCAG 2.5.5) without inflating the desktop density.
const base =
  'inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium ' +
  'transition-[background-color,filter,color] duration-150 ease-out ' +
  'disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 ' +
  '[@media(pointer:coarse)]:min-h-11';

/** Shared classes so a Link can look like a Button without nesting <a> in <button>. */
export function buttonClasses(variant: Variant = 'primary', size: Size = 'md', className?: string) {
  return cn(base, variant === 'link' ? 'text-13' : sizes[size], variants[variant], className);
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Shows a spinner, sets aria-busy and disables the button. */
  loading?: boolean;
}

export function Spinner({ className }: { className?: string }) {
  // The one sanctioned looping animation: an indeterminate "working" indicator that
  // exists only while a request is in flight. Static under reduced motion.
  return (
    <span
      aria-hidden
      className={cn('h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent', className)}
    />
  );
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, className)}
      {...props}
    >
      {loading && <Spinner />}
      {children}
    </button>
  ),
);
Button.displayName = 'Button';
