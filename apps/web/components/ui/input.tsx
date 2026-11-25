import * as React from 'react';
import { cn } from '../../lib/utils';

/** Shared control chrome for Input / Textarea / Select. Border is --control (≥3:1). */
export const controlClasses =
  'w-full rounded-md border border-control bg-surface-1 px-3 text-sm text-foreground ' +
  'placeholder:text-subtle-foreground ' +
  'transition-colors duration-150 ease-out hover:border-muted-foreground ' +
  'aria-[invalid=true]:border-critical ' +
  'disabled:cursor-not-allowed disabled:opacity-50 ' +
  // 16px on small screens stops iOS zooming the page on focus.
  'max-sm:text-base [@media(pointer:coarse)]:min-h-11';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input ref={ref} className={cn('flex h-9', controlClasses, className)} {...props} />
  ),
);
Input.displayName = 'Input';
