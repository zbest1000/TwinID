import * as React from 'react';
import { StatusPill, REMOVAL_STATUS } from '../../../../components/ui/status-pill';
import { SEVERITY, type SeverityLevel } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import type { DisplayStatus } from '../../../../lib/api';

/**
 * Workflow-only states the API can return that are not in the shared removal
 * vocabulary (lib/removal-status.ts). StatusPill would map unknown values to
 * "Could not verify", which would be wrong, so these render a matching local pill.
 * TODO(foundation): consider adding these to lib/removal-status.ts.
 */
const EXTRA: Record<string, { label: string; explanation: string; tone: SeverityLevel; glyph: 'triangle' | 'clock' | 'ring' | 'dash' }> = {
  broker_declined: {
    label: 'Request declined',
    explanation: 'The broker refused the request. Read the reply and decide how to follow up.',
    tone: 'high',
    glyph: 'triangle',
  },
  submitting: { label: 'Sending', explanation: 'The request is being sent right now.', tone: 'low', glyph: 'clock' },
  not_submitted: {
    label: 'Not sent yet',
    explanation: 'The request is prepared but nothing has gone to the broker.',
    tone: 'low',
    glyph: 'ring',
  },
  not_requested: {
    label: 'No removal requested',
    explanation: 'You chose to keep or monitor this. Nothing is sent.',
    tone: 'low',
    glyph: 'dash',
  },
};

const PATHS = {
  triangle: <path d="M6 1.2 11.4 10.6H.6z" fill="currentColor" />,
  clock: (
    <>
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  ring: <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2" />,
  dash: <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
};

export function isCanonical(status: string): boolean {
  return status in REMOVAL_STATUS;
}

export function statusMeta(status: DisplayStatus | string): { label: string; explanation: string } {
  if (status in REMOVAL_STATUS) {
    const m = REMOVAL_STATUS[status as keyof typeof REMOVAL_STATUS];
    return { label: m.label, explanation: m.explanation };
  }
  const e = EXTRA[status];
  return e ? { label: e.label, explanation: e.explanation } : { label: 'Unknown', explanation: '' };
}

export function ActionStatus({
  status,
  explain,
  label,
  className,
}: {
  status: DisplayStatus | string;
  explain?: boolean;
  /** Overrides the shared word, e.g. "Not removable — public record". */
  label?: string;
  className?: string;
}) {
  if (isCanonical(status) || !EXTRA[status]) {
    return <StatusPill status={status} explain={explain} label={label} className={className} />;
  }
  const e = EXTRA[status]!;
  const pill = (
    <span
      title={explain ? undefined : e.explanation}
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium',
        e.tone === 'low' ? 'text-muted-foreground' : SEVERITY[e.tone].text,
        !explain && className,
      )}
    >
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0">
        {PATHS[e.glyph]}
      </svg>
      {e.label}
    </span>
  );
  if (!explain) return pill;
  return (
    <div className={cn('min-w-0', className)}>
      {pill}
      <p className="mt-0.5 text-xs text-muted-foreground">{e.explanation}</p>
    </div>
  );
}
