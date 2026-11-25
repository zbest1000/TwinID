import * as React from 'react';
import { cn } from '../../lib/utils';
import { confidenceFor } from '../../lib/severity';

/**
 * "Is this really you?" — score → bar + plain-language word.
 * `variant="bar"` (detail views): bar with "91% · Almost certainly you" beneath.
 * `variant="inline"` (list rows): "91% match" in mono, word available to screen readers.
 * Confidence is neutral information: the bar is always the accent, never a severity colour.
 */
export function ConfidenceMeter({
  score,
  variant = 'bar',
  showWord = true,
  className,
}: {
  /** 0–100. */
  score: number;
  variant?: 'bar' | 'inline';
  showWord?: boolean;
  className?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(score)));
  const meta = confidenceFor(pct);

  if (variant === 'inline') {
    return (
      <span className={cn('whitespace-nowrap font-mono text-xs text-muted-foreground', className)}>
        <span className="font-medium text-foreground">{pct}%</span> match
        <span className="sr-only">, {meta.label.toLowerCase()}</span>
      </span>
    );
  }

  return (
    <div className={cn('min-w-0', className)}>
      <div
        role="meter"
        aria-label="Match confidence"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}%, ${meta.label}`}
        className="h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          className="h-full origin-left rounded-full bg-primary transition-transform duration-200 ease-out"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      {showWord && (
        <p className="mt-1.5 text-xs font-medium text-foreground">
          <span className="font-mono">{pct}%</span> · {meta.label}
        </p>
      )}
    </div>
  );
}
