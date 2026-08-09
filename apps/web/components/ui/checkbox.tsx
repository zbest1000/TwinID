import * as React from 'react';
import { cn } from '../../lib/utils';

/** Native checkbox tinted with the brand accent (`accent-primary`) so it renders
 * teal instead of the OS default blue — the cheapest fix for the most visible
 * brand break. Pair with a <label> so the whole label is the click target. */
export const Checkbox = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="checkbox"
    className={cn('h-4 w-4 shrink-0 rounded border-input accent-primary', className)}
    {...props}
  />
));
Checkbox.displayName = 'Checkbox';
