import * as React from 'react';
import { cn } from '../../lib/utils';

/** Native checkbox tinted with the accent (accent-color follows the theme).
 * Pair with a <label> so the whole label is the click target (≥44px tall on touch). */
export const Checkbox = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="checkbox"
    className={cn('h-4 w-4 shrink-0 cursor-pointer rounded-sm accent-primary disabled:cursor-not-allowed', className)}
    {...props}
  />
));
Checkbox.displayName = 'Checkbox';
