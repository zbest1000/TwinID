import * as React from 'react';
import { cn } from '../../lib/utils';
import { SEVERITY, type SeverityLevel } from '../../lib/severity';

/**
 * Severity glyphs — the shape carries the meaning, colour only reinforces it:
 * critical = filled diamond, high = filled triangle, medium = half circle,
 * low = outline circle, resolved = check.
 */
const GLYPHS: Record<SeverityLevel, React.ReactNode> = {
  critical: <path d="M6 .8 11.2 6 6 11.2.8 6z" fill="currentColor" />,
  high: <path d="M6 1.2 11.4 10.6H.6z" fill="currentColor" />,
  medium: (
    <>
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 1.4a4.6 4.6 0 0 1 0 9.2z" fill="currentColor" />
    </>
  ),
  low: <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.5" />,
  resolved: (
    <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  ),
};

export function SeverityGlyph({
  level,
  size = 12,
  className,
  title,
}: {
  level: SeverityLevel;
  size?: number;
  className?: string;
  /** Give a title only when the glyph stands alone (no visible word next to it). */
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      className={cn('shrink-0', SEVERITY[level].text, className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {GLYPHS[level]}
    </svg>
  );
}

/**
 * Risk level → glyph + word + colour. The ONLY way to show severity.
 * `variant="soft"` adds a tinted pill; `iconOnly` hides the word visually but keeps
 * it for screen readers (use only in dense lists that have a legend).
 */
export function SeverityBadge({
  level,
  children,
  suffix,
  variant = 'plain',
  iconOnly,
  className,
}: {
  level: SeverityLevel;
  /** Overrides the word (default: Critical / High / Medium / Low / Resolved). */
  children?: React.ReactNode;
  /** Appended to the default word, e.g. suffix="risk" → "High risk". */
  suffix?: string;
  variant?: 'plain' | 'soft';
  iconOnly?: boolean;
  className?: string;
}) {
  const meta = SEVERITY[level];
  const word = children ?? (suffix ? `${meta.label} ${suffix}` : meta.label);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium',
        meta.text,
        variant === 'soft' && cn('rounded-full px-2 leading-[18px]', meta.softBg),
        className,
      )}
    >
      <SeverityGlyph level={level} />
      {iconOnly ? <span className="sr-only">{word}</span> : word}
    </span>
  );
}
