import * as React from 'react';
import { cn } from '../../lib/utils';

/** Native <select> styled to the system. Width-neutral: filter bars size to content,
 * form fields pass `w-full`. */
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'h-9 appearance-none rounded-md border border-control bg-surface-1 pl-3 pr-9 text-sm text-foreground select-chevron',
        'transition-colors duration-150 ease-out hover:border-muted-foreground',
        'aria-[invalid=true]:border-critical disabled:cursor-not-allowed disabled:opacity-50',
        'max-sm:text-base [@media(pointer:coarse)]:min-h-11',
        className,
      )}
      {...props}
    />
  ),
);
Select.displayName = 'Select';
