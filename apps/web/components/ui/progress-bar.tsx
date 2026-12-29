import * as React from 'react';
import { cn } from '../../lib/utils';
import { SEVERITY, type SeverityLevel } from '../../lib/severity';

/**
 * Determinate progress only — it must reflect a real count (sources checked, steps
 * done, days elapsed). Never drive it from a timer, and there is no indeterminate
 * variant on purpose (no fake progress).
 */
export function ProgressBar({
  value,
  max = 100,
  label,
  valueText,
  tone = 'accent',
  size = 'md',
  className,
}: {
  value: number;
  max?: number;
  /** Accessible name, e.g. "Scan progress". */
  label: string;
  /** Human reading, e.g. "38 of 190 sources checked". */
  valueText?: string;
  tone?: 'accent' | 'neutral' | SeverityLevel;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.max(0, Math.min(safeMax, Number.isFinite(value) ? value : 0));
  const fill = tone === 'accent' ? 'bg-primary' : tone === 'neutral' ? 'bg-subtle-foreground' : SEVERITY[tone].bg;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
      aria-valuetext={valueText}
      className={cn(
        'w-full overflow-hidden rounded-full bg-surface-3',
        size === 'sm' ? 'h-1' : size === 'lg' ? 'h-2' : 'h-1.5',
        className,
      )}
    >
      <div
        className={cn('h-full w-full origin-left rounded-full transition-transform duration-200 ease-out', fill)}
        style={{ transform: `scaleX(${clamped / safeMax})` }}
      />
    </div>
  );
}
