import * as React from 'react';
import { cn } from '../../lib/utils';

type Tone = 'info' | 'success' | 'warning' | 'error';

// Status is never conveyed by color alone (a11y rule): each tone has an icon glyph + label.
const tones: Record<Tone, { wrap: string; glyph: string; label: string }> = {
  info: { wrap: 'border-border bg-muted text-foreground', glyph: 'ℹ', label: 'Note' },
  success: { wrap: 'border-success/30 bg-success/10 text-foreground', glyph: '✓', label: 'Success' },
  warning: { wrap: 'border-warning/40 bg-warning/10 text-foreground', glyph: '!', label: 'Warning' },
  error: {
    wrap: 'border-destructive/40 bg-destructive/10 text-foreground',
    glyph: '✕',
    label: 'Error',
  },
};

export function Alert({
  tone = 'info',
  title,
  label,
  children,
  className,
}: {
  tone?: Tone;
  title?: string;
  // Overrides the screen-reader status word (default derived from tone). Use when the tone's
  // colour is right but its generic label isn't — e.g. a breach result is red but not an "Error".
  label?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const t = tones[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex gap-3 rounded-md border p-3 text-sm', t.wrap, className)}>
      <span aria-hidden className="mt-0.5 font-bold">
        {t.glyph}
      </span>
      <div>
        <span className="sr-only">{label ?? t.label}: </span>
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5 text-muted-foreground')}>{children}</div>}
      </div>
    </div>
  );
}
