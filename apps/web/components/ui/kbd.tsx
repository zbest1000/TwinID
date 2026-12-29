import * as React from 'react';
import { cn } from '../../lib/utils';

/** Keyboard key hint, e.g. <Kbd>⌘K</Kbd>. Decorative next to a labelled control. */
export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-border px-1 font-mono text-2xs leading-none text-subtle-foreground',
        className,
      )}
      {...props}
    />
  );
}
