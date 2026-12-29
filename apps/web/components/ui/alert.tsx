import * as React from 'react';
import { cn } from '../../lib/utils';

type Tone = 'info' | 'success' | 'warning' | 'error';

// Calm by design: every tone sits on the same neutral surface; only the glyph carries
// colour (no red chrome). Status is never colour-only — each tone has a glyph and a
// screen-reader word.
const tones: Record<Tone, { glyph: React.ReactNode; color: string; label: string }> = {
  info: {
    color: 'text-muted-foreground',
    label: 'Note',
    glyph: (
      <>
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 7.2v3.6M8 4.9v.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
  success: {
    color: 'text-resolved',
    label: 'Success',
    glyph: <path d="M2.6 8.4l3.4 3.4 7.4-7.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  },
  warning: {
    color: 'text-high',
    label: 'Warning',
    glyph: <path d="M8 1.8l6.8 11.8H1.2z" fill="currentColor" />,
  },
  error: {
    color: 'text-critical',
    label: 'Error',
    glyph: <path d="M8 1.2L14.8 8 8 14.8 1.2 8z" fill="currentColor" />,
  },
};

export function Alert({
  tone = 'info',
  title,
  label,
  action,
  children,
  className,
}: {
  tone?: Tone;
  title?: string;
  /** Overrides the screen-reader status word (default derived from tone). */
  label?: string;
  /** Optional button(s) on the right, e.g. Retry / Resend. */
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const t = tones[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border border-border bg-surface-2 px-3.5 py-3 text-sm', className)}
    >
      <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className={cn('mt-0.5 shrink-0', t.color)}>
        {t.glyph}
      </svg>
      <div className="min-w-0 flex-1 basis-48">
        <span className="sr-only">{label ?? t.label}: </span>
        {title && <p className="font-medium text-foreground">{title}</p>}
        {children && <div className={cn('text-13', title ? 'mt-0.5 text-muted-foreground' : 'text-foreground')}>{children}</div>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}
