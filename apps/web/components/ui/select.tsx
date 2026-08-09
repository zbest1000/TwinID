import * as React from 'react';
import { cn } from '../../lib/utils';

/** Native <select> styled to the design system — one source of truth for control
 * height/border/padding so filter dropdowns don't drift between pages. */
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        // width-neutral: filter bars size to content, form fields pass `w-full`.
        // `appearance-none` + `select-chevron` replace the OS-native dropdown arrow
        // (often a system-accent colour) with a brand-neutral one.
        'h-9 appearance-none rounded-md border border-input bg-card pl-3 pr-9 text-sm text-foreground select-chevron',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
Select.displayName = 'Select';
