import * as React from 'react';
import { cn } from '../../lib/utils';

type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-muted-foreground',
  primary: 'bg-primary-soft text-primary',
  success: 'bg-resolved-soft text-resolved',
  warning: 'bg-high-soft text-high',
  danger: 'bg-critical-soft text-critical',
};

// A leading glyph so semantic tones never rely on colour alone (WCAG 1.4.1).
const glyphs: Partial<Record<Tone, string>> = {
  success: '✓',
  warning: '▲',
  danger: '◆',
};

/**
 * Small neutral chip for counts, categories and generic states.
 * For risk use <SeverityBadge>; for removal states use <StatusPill>.
 */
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
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium leading-[18px]',
        tones[tone],
        className,
      )}
    >
      {mark && (
        <span aria-hidden className="text-[9px]">
          {mark}
        </span>
      )}
      {children}
    </span>
  );
}
