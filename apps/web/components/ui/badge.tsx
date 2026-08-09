import * as React from 'react';
import { cn } from '../../lib/utils';

type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const tones: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning-foreground',
  danger: 'bg-destructive/10 text-destructive',
};

// A leading glyph so semantic tones don't rely on colour alone (WCAG 1.4.1,
// ~8% of men have colour-vision deficiency). Neutral/primary carry no status.
const glyphs: Partial<Record<Tone, string>> = {
  success: '✓',
  warning: '!',
  danger: '!',
};

export function Badge({
  tone = 'neutral',
  glyph = true,
  className,
  children,
}: {
  tone?: Tone;
  /** Set false to suppress the status glyph (e.g. when the label is already a symbol). */
  glyph?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const mark = glyph ? glyphs[tone] : undefined;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium',
        tones[tone],
        className,
      )}
    >
      {mark && <span aria-hidden>{mark}</span>}
      {children}
    </span>
  );
}
