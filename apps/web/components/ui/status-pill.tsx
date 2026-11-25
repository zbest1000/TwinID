import * as React from 'react';
import { cn } from '../../lib/utils';
import { SEVERITY } from '../../lib/severity';
import { describe, type RemovalStatus, type StatusGlyph } from '../../lib/removal-status';

export { describe, REMOVAL_STATUS, normalizeRemovalStatus } from '../../lib/removal-status';
export type { RemovalStatus, RemovalStatusView } from '../../lib/removal-status';

const GLYPHS: Record<StatusGlyph, React.ReactNode> = {
  check: <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  half: (
    <>
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 1.4a4.6 4.6 0 0 1 0 9.2z" fill="currentColor" />
    </>
  ),
  ring: <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.5" />,
  clock: (
    <>
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  triangle: <path d="M6 1.2 11.4 10.6H.6z" fill="currentColor" />,
  question: (
    <>
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.7 4.8a1.4 1.4 0 1 1 1.9 1.3c-.4.2-.6.4-.6.8M6 8.6v.1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </>
  ),
  dash: <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
};

/**
 * Removal state → glyph + label (+ optional one-line explanation).
 * States are precise on purpose: "Broker says removed" is not "Verified gone".
 * Accepts the canonical states and the API's legacy spellings (see lib/removal-status).
 */
export function StatusPill({
  status,
  explain,
  variant = 'plain',
  label,
  detail,
  className,
}: {
  status: RemovalStatus | string;
  /** Also render the one-line explanation under the label (legend / detail views). */
  explain?: boolean;
  variant?: 'plain' | 'soft';
  /** Overrides the label (e.g. the API's `displayLabel`). Glyph and tone still follow `status`. */
  label?: string;
  /** Overrides the explanation (e.g. the API's `displayDetail`, which can name dates). */
  detail?: string;
  className?: string;
}) {
  const base = describe(status);
  const meta = { ...base, label: label ?? base.label, explanation: detail ?? base.explanation };
  const tone = SEVERITY[meta.tone];
  const pill = (
    <span
      title={explain ? undefined : meta.explanation}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium',
        tone.text,
        variant === 'soft' && cn('rounded-full px-2 leading-[18px]', tone.softBg),
        !explain && className,
      )}
    >
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0">
        {GLYPHS[meta.glyph]}
      </svg>
      {meta.label}
    </span>
  );
  if (!explain) return pill;
  return (
    <div className={cn('min-w-0', className)}>
      {pill}
      <p className="mt-0.5 text-xs text-muted-foreground">{meta.explanation}</p>
    </div>
  );
}
