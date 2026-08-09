'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../lib/auth-context';
import {
  api,
  ApiError,
  type ConsentState,
  type ExposureScore,
  type Finding,
  type IdentitySnapshot,
  type RiskBand,
  type ScanSummary,
} from '../../lib/api';
import { Button, buttonClasses } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { Alert } from '../../components/ui/alert';
import { LoadingRows } from '../../components/ui/skeleton';
import { cn } from '../../lib/utils';

interface Step {
  label: string;
  done: boolean;
  href: string;
  cta: string;
  detail: string;
}

const RISK_TONE: Record<RiskBand, 'danger' | 'warning' | 'neutral'> = {
  high: 'danger',
  moderate: 'warning',
  low: 'neutral',
};
const RISK_LABEL: Record<RiskBand, string> = { high: 'High', moderate: 'Moderate', low: 'Low' };

export default function Dashboard() {
  const { user } = useAuth();
  const [signals, setSignals] = useState(0);
  const [consentCount, setConsentCount] = useState(0);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [exposure, setExposure] = useState<ExposureScore | null>(null);
  const [recent, setRecent] = useState<Finding[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<ScanSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Fetch failures surface as an error Alert instead of pristine-looking zeros (F54).
  const refresh = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    const [identities, consents, exposureScore, findings] = await Promise.allSettled([
      api.get<IdentitySnapshot[]>('/identities'),
      api.get<ConsentState[]>('/consent'),
      api.get<ExposureScore>('/exposure/score'),
      api.get<Finding[]>('/findings'),
    ]);
    if (identities.status === 'fulfilled') {
      setSignals(identities.value[0]?.signalCount ?? 0);
      setFirstName(
        identities.value[0]?.identity?.preferredName ||
          identities.value[0]?.identity?.legalFirstName ||
          null,
      );
    }
    if (consents.status === 'fulfilled') {
      setConsentCount(consents.value.filter((x) => x.granted).length);
    }
    if (exposureScore.status === 'fulfilled') setExposure(exposureScore.value);
    if (findings.status === 'fulfilled') setRecent(findings.value.slice(0, 7));
    const firstFailure = [identities, consents, exposureScore, findings].find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    if (firstFailure) {
      setLoadError(
        firstFailure.reason instanceof ApiError
          ? firstFailure.reason.message
          : 'Some of your dashboard data could not be loaded. Refresh to try again.',
      );
    } else {
      setLoadError(null);
    }
    setLoading(false);
  }, [user.emailVerified]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const steps: Step[] = [
    { label: 'Verify your email', done: user.emailVerified, href: '/app', cta: 'Check inbox', detail: 'Confirm your address to unlock scans.' },
    { label: 'Build your identity profile', done: signals >= 3, href: '/app/identity', cta: 'Add details', detail: `${signals} of 3 signals added.` },
    { label: 'Choose what to scan', done: consentCount > 0, href: '/app/consent', cta: 'Set consent', detail: 'Nothing is scanned without consent.' },
    { label: 'Add a second factor', done: user.mfaEnabled, href: '/app/security', cta: 'Enable MFA', detail: 'Authenticator app or passkey.' },
  ];
  const completed = steps.filter((s) => s.done).length;
  const pct = Math.round((completed / steps.length) * 100);
  const canScan = signals >= 3 && consentCount > 0;
  const onboarding = completed < steps.length;

  async function runScan() {
    setScanning(true);
    setError(null);
    setScanResult(null);
    try {
      const summary = await api.post<ScanSummary>('/discover/start');
      setScanResult(summary);
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Scan failed. Please try again.');
    } finally {
      setScanning(false);
    }
  }

  const score = exposure?.score ?? null;
  const scoreTone = score === null ? 'neutral' : score >= 70 ? 'success' : score >= 40 ? 'warning' : 'danger';
  const t = exposure?.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {firstName ? `Welcome back, ${firstName}` : 'Welcome to TwinID'}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {onboarding
              ? 'A few quick steps and your first scan will be accurate and consent-gated.'
              : 'Your digital footprint at a glance.'}
          </p>
        </div>
        <Button onClick={runScan} loading={scanning} disabled={!canScan}>
          {score === null ? 'Run your first scan' : 'Run scan again'}
        </Button>
      </div>

      {loadError && (
        <Alert tone="error" title="Some data failed to load">
          {loadError}
        </Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      {scanResult && (
        <Alert tone="success" title={`Scan complete — ${scanResult.found} findings`}>
          {(scanResult.byBand.very_high ?? 0) + (scanResult.byBand.high ?? 0)} high-confidence matches.{' '}
          {scanResult.suppressed > 0 && `Hid ${scanResult.suppressed} likely-false matches. `}
          <Link href="/app/findings" className="font-medium underline">
            Review them →
          </Link>
        </Alert>
      )}

      {loading ? (
        <>
          <LoadingRows variant="stats" />
          <LoadingRows variant="cards" rows={1} />
        </>
      ) : (
        <>
      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Exposure score" value={score ?? '—'} suffix={score !== null ? '/100' : undefined} bar={score} barTone={scoreTone} />
        <Kpi label="Findings" value={t?.total ?? 0} />
        <Kpi label="High risk (yours)" value={t?.highRiskConfirmed ?? 0} accent={(t?.highRiskConfirmed ?? 0) > 0 ? 'danger' : undefined} />
        <Kpi label="Removed" value={t?.removed ?? 0} accent={(t?.removed ?? 0) > 0 ? 'success' : undefined} />
      </div>

      {/* Main grid */}
      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Recent findings</CardTitle>
              <Link href="/app/findings" className={buttonClasses('outline', 'sm')}>
                View all
              </Link>
            </div>
            <CardDescription>Highest-risk first.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {recent.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-muted-foreground">
                {canScan
                  ? 'Run a scan to see where you appear online.'
                  : 'Add identity signals and grant consent to enable scanning.'}
              </p>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {recent.map((f) => (
                  <li key={f.id}>
                    <Link
                      href="/app/findings"
                      className="row-hover flex items-center gap-3 px-4 py-2 hover:bg-muted/60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{f.title ?? 'Public mention'}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {f.sourceName ?? f.sourceType ?? 'Unknown source'}
                        </p>
                      </div>
                      <Badge tone="neutral" glyph={false}>
                        {f.confidenceScore}%
                      </Badge>
                      <Badge tone={RISK_TONE[f.riskBand]}>{RISK_LABEL[f.riskBand]}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {onboarding ? (
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Getting started</CardTitle>
                <Badge tone="primary" glyph={false}>
                  {completed}/{steps.length}
                </Badge>
              </div>
              <CardDescription>Complete these for an accurate scan.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Onboarding progress"
              >
                <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
              </div>
              <ul className="space-y-2.5">
                {steps.map((s) => (
                  <li key={s.label} className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px]',
                          s.done ? 'bg-success text-success-foreground' : 'border border-input text-muted-foreground',
                        )}
                      >
                        {s.done ? '✓' : ''}
                      </span>
                      <div>
                        <p className="text-sm font-medium">
                          {s.label}
                          {s.done && <span className="sr-only"> (completed)</span>}
                        </p>
                        <p className="text-xs text-muted-foreground">{s.detail}</p>
                      </div>
                    </div>
                    {!s.done && (
                      <Link href={s.href} className={buttonClasses('ghost', 'sm')}>
                        {s.cta}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Exposure breakdown</CardTitle>
              <CardDescription>Where your risk concentrates.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Bar label="Privacy" value={exposure?.privacyComponent} />
              <Bar label="Security" value={exposure?.securityComponent} />
              <Bar label="Reputation" value={exposure?.reputationComponent} />
              <Link href="/app/reports" className={cn(buttonClasses('outline', 'sm'), 'mt-1 w-full')}>
                View full report
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
        </>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  suffix,
  bar,
  barTone,
  accent,
}: {
  label: string;
  value: number | string;
  suffix?: string;
  bar?: number | null;
  barTone?: string;
  accent?: 'danger' | 'success';
}) {
  const accentColor = accent === 'danger' ? 'text-destructive' : accent === 'success' ? 'text-success' : '';
  const barColor =
    barTone === 'success'
      ? 'bg-success'
      : barTone === 'warning'
        ? 'bg-warning'
        : barTone === 'danger'
          ? 'bg-destructive'
          : 'bg-primary';
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums tracking-tight', accentColor)}>
        {value}
        {suffix && <span className="text-base font-medium text-muted-foreground">{suffix}</span>}
      </p>
      {typeof bar === 'number' && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
          <div className={cn('h-full', barColor)} style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} />
        </div>
      )}
    </div>
  );
}

function Bar({ label, value }: { label: string; value: number | null | undefined }) {
  const v = value ?? 0;
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{v}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: `${Math.min(100, v)}%` }} />
      </div>
    </div>
  );
}
