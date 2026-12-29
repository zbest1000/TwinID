import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Panel. Hairline border, no shadow. `tone="raised"` is the dark-mode elevation
 * pattern (a lighter surface, no border) — use it for the ONE hero panel of a view
 * and for inline detail panes.
 */
export function Card({
  className,
  lift,
  tone = 'default',
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  /** Interactive card: hover strengthens the border (never lifts). */
  lift?: boolean;
  tone?: 'default' | 'raised';
}) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-lg border text-card-foreground',
        tone === 'raised' ? 'border-transparent bg-surface-2' : 'border-border bg-surface-1',
        lift && 'card-lift hover:border-control',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  action,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  /** Right-aligned slot on the title row: a link, a count, a SeverityBadge. */
  action?: React.ReactNode;
}) {
  if (action) {
    return (
      <div className={cn('flex items-baseline justify-between gap-3 px-4 pb-2 pt-3.5', className)} {...props}>
        <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
        <div className="shrink-0">{action}</div>
      </div>
    );
  }
  return (
    <div className={cn('flex flex-col gap-0.5 px-4 pb-2 pt-3.5', className)} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({
  className,
  variant = 'title',
  ...props
}: React.HTMLAttributes<HTMLHeadingElement> & {
  /** `label` = the quiet 13px panel label from the mockup (dashboard tiles). */
  variant?: 'title' | 'label';
}) {
  return (
    <h2
      className={cn(
        variant === 'label' ? 'text-13 font-medium text-muted-foreground' : 'text-sm font-semibold text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-13 text-muted-foreground', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4 pt-0', className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex items-center gap-2 p-4 pt-0', className)} {...props} />;
}
