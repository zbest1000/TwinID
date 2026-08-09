import * as React from 'react';
import { Card, CardContent } from './card';
import { cn } from '../../lib/utils';

/** Calm "radar" glyph — evokes scanning for exposures without an alarming icon. */
function RadarGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="12" cy="12" r="7.5" opacity="0.55" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" opacity="0.55" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Designed empty state — a branded glyph, a clear headline, supportive copy, and an
 * optional action. Replaces the "blank centered paragraph" empty states so a page
 * with no data reads as intentional, not broken (important on a page like Findings
 * where the first visit is a high-anxiety moment).
 */
export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
}: {
  title: string;
  description: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardContent className="flex flex-col items-center gap-1 py-12 text-center">
        <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-primary-soft text-primary">
          {icon ?? <RadarGlyph />}
        </div>
        <p className="font-medium">{title}</p>
        <p className={cn('max-w-sm text-sm text-muted-foreground')}>{description}</p>
        {action && <div className="mt-3">{action}</div>}
      </CardContent>
    </Card>
  );
}
