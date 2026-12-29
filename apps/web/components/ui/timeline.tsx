import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Vertical evidence trail. Mono timestamps, hairline rail. State is shown by the
 * dot's shape (filled = done, ringed = current, hollow = pending) plus a
 * screen-reader word — not by colour alone.
 *
 *   <Timeline>
 *     <TimelineItem time="2026-11-04 09:12 UTC" title="Request sent" state="done">
 *       We shared only your name and the listing URL.
 *     </TimelineItem>
 *     <TimelineItem time="2026-12-21" state="pending">Next automatic re-check.</TimelineItem>
 *   </Timeline>
 */
export function Timeline({ className, ...props }: React.OlHTMLAttributes<HTMLOListElement>) {
  return <ol className={cn('ml-1 grid gap-3 border-l border-border pl-4', className)} {...props} />;
}

export type TimelineState = 'done' | 'current' | 'pending';

const STATE_WORD: Record<TimelineState, string> = { done: 'Done', current: 'In progress', pending: 'Upcoming' };

export function TimelineItem({
  time,
  dateTime,
  title,
  state = 'done',
  children,
  className,
}: {
  /** Display timestamp, already formatted (e.g. "2026-11-04 09:12 UTC"). */
  time?: string;
  /** Machine-readable value for <time dateTime>. */
  dateTime?: string;
  title?: React.ReactNode;
  state?: TimelineState;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <li className={cn('relative text-13 text-muted-foreground', className)}>
      <span
        aria-hidden
        className={cn(
          'absolute -left-[20.5px] top-[7px] h-2 w-2 rounded-full border',
          state === 'done' && 'border-resolved bg-resolved',
          state === 'current' && 'border-primary bg-surface-1 ring-2 ring-primary/30',
          state === 'pending' && 'border-control bg-surface-3',
        )}
      />
      <span className="sr-only">{STATE_WORD[state]}: </span>
      {time && (
        <time dateTime={dateTime} className="block font-mono text-2xs text-subtle-foreground">
          {time}
        </time>
      )}
      {title && <span className="font-medium text-foreground">{title} </span>}
      {children}
    </li>
  );
}
