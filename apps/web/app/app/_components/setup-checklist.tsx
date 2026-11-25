'use client';

import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle, ProgressBar, SeverityGlyph, buttonClasses } from '../../../components/ui';
import { cn } from '../../../lib/utils';
import { SIGNALS_NEEDED } from './use-setup';

export interface SetupStep {
  key: string;
  label: string;
  detail: string;
  done: boolean;
  /** null = we could not load the data behind this step (shown as unknown, never as done/undone). */
  known: boolean;
  href: string | null;
  cta: string;
}

export function buildSteps(input: {
  emailVerified: boolean;
  mfaEnabled: boolean;
  signals: number | null;
  consentGranted: number | null;
}): SetupStep[] {
  const { emailVerified, mfaEnabled, signals, consentGranted } = input;
  return [
    {
      key: 'email',
      label: 'Verify your email',
      detail: emailVerified ? 'Confirmed.' : 'Use the link we sent you. Scans start once it is confirmed.',
      done: emailVerified,
      known: true,
      href: null,
      cta: 'See banner',
    },
    {
      key: 'signals',
      label: 'Add identity details',
      detail:
        signals === null
          ? 'We could not load your profile.'
          : `${signals} ${signals === 1 ? 'signal' : 'signals'} added (${SIGNALS_NEEDED} needed). More details mean fewer false matches.`,
      done: signals !== null && signals >= SIGNALS_NEEDED,
      known: signals !== null,
      href: '/app/identity',
      cta: 'Add details',
    },
    {
      key: 'consent',
      label: 'Choose what we may check',
      detail:
        consentGranted === null
          ? 'We could not load your consent settings.'
          : consentGranted > 0
            ? `${consentGranted} of 5 kinds of source allowed. Nothing else is checked.`
            : 'Nothing is checked without your consent.',
      done: consentGranted !== null && consentGranted > 0,
      known: consentGranted !== null,
      href: '/app/consent',
      cta: 'Choose sources',
    },
    {
      key: 'mfa',
      label: 'Turn on two-step sign-in',
      detail: mfaEnabled ? 'On.' : 'An authenticator app or passkey keeps this account yours.',
      done: mfaEnabled,
      known: true,
      href: '/app/security',
      cta: 'Turn on',
    },
  ];
}

/** Full checklist (shown instead of empty tiles before there is anything to show). */
export function SetupChecklist({ steps, className }: { steps: SetupStep[]; className?: string }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <Card className={className}>
      <CardHeader
        action={
          <span className="font-mono text-xs tabular-nums text-subtle-foreground">
            {done} of {steps.length} done
          </span>
        }
      >
        <CardTitle variant="label">Finish setting up</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ProgressBar value={done} max={steps.length} label="Setup progress" valueText={`${done} of ${steps.length} steps done`} />
        <ul className="divide-y divide-border">
          {steps.map((s) => (
            <li key={s.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
              <div className="flex min-w-0 flex-1 basis-56 items-start gap-2.5">
                <span className="mt-1">
                  <SeverityGlyph level={s.done ? 'resolved' : 'low'} title={s.done ? 'Done' : s.known ? 'To do' : 'Unknown'} />
                </span>
                <div className="min-w-0">
                  <p className={cn('text-sm font-medium', s.done ? 'text-muted-foreground' : 'text-foreground')}>{s.label}</p>
                  <p className="text-xs text-subtle-foreground">{s.detail}</p>
                </div>
              </div>
              {!s.done && s.href && (
                <Link href={s.href} className={buttonClasses('outline', 'sm')}>
                  {s.cta}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** One-line reminder once the dashboard has real data but setup is not finished. */
export function SetupStrip({ steps }: { steps: SetupStep[] }) {
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done && s.known);
  if (!next) return null;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          <span className="shrink-0 font-mono text-xs tabular-nums text-subtle-foreground">
            {done}/{steps.length}
          </span>
          <div className="w-16 shrink-0">
            <ProgressBar
              value={done}
              max={steps.length}
              size="sm"
              label="Setup progress"
              valueText={`${done} of ${steps.length} setup steps done`}
            />
          </div>
          <p className="min-w-0 text-13">
            <span className="font-medium text-foreground">{next.label}.</span>{' '}
            <span className="text-muted-foreground">{next.detail}</span>
          </p>
        </div>
        {next.href && (
          <Link href={next.href} className={buttonClasses('outline', 'sm')}>
            {next.cta}
          </Link>
        )}
      </div>
    </Card>
  );
}
