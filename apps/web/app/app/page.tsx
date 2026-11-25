'use client';

/*
 * Dashboard — FOUNDATION PASS ONLY. This page was converted just far enough to prove
 * the design system (PageHeader, ScoreRing, Kpi, SeverityBadge, ConfidenceMeter,
 * ProgressBar, Sparkline, Card tones). The page engineer owns the full rebuild.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../lib/auth-context';
import {
  api,
  ApiError,
  DATA_CHANGED_EVENT,
  scanApi,
  type ConsentState,
  type ExposureScore,
  type Finding,
  type IdentitySnapshot,
  type ScanProgress,
  type ScanSummary,
} from '../../lib/api';
import { scoreBandFor, severityForFinding } from '../../lib/severity';
import { Alert } from '../../components/ui/alert';
import { Button, buttonClasses } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { ConfidenceMeter } from '../../components/ui/confidence-meter';
import { EmptyState } from '../../components/ui/empty-state';
import { Kpi } from '../../components/ui/kpi';
import { PageHeader } from '../../components/ui/page-header';
import { ProgressBar } from '../../components/ui/progress-bar';
import { ScoreRing } from '../../components/ui/score-ring';
import { SeverityBadge } from '../../components/ui/severity-badge';
import { LoadingRows } from '../../components/ui/skeleton';
import { Sparkline } from '../../components/ui/sparkline';

interface Step {
  label: string;
  done: boolean;
  href: string;
  cta: string;
  detail: string;
}

interface HistoryPoint {
  score: number;
  computedAt: string;
}

const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

export default function Dashboard() {
  const { user } = useAuth();
  const [signals, setSignals] = useState(0);
  const [consentCount, setConsentCount] = useState(0);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [exposure, setExposure] = useState<ExposureScore | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [recent, setRecent] = useState<Finding[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scanResult, setScanResult] = useState<ScanSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const alive = useRef(true);

  // Fetch failures surface as an error Alert instead of pristine-looking zeros.
  const refresh = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    const [identities, consents, exposureScore, findings, hist] = await Promise.allSettled([
      api.get<IdentitySnapshot[]>('/identities'),
      api.get<ConsentState[]>('/consent'),
      api.get<ExposureScore>('/exposure/score'),
      api.get<Finding[]>('/findings'),
      api.get<HistoryPoint[]>('/exposure/history'),
    ]);
    if (identities.status === 'fulfilled') {
      setSignals(identities.value[0]?.signalCount ?? 0);
      setFirstName(
        identities.value[0]?.identity?.preferredName || identities.value[0]?.identity?.legalFirstName || null,
      );
    }
    if (consents.status === 'fulfilled') setConsentCount(consents.value.filter((x) => x.granted).length);
    if (exposureScore.status === 'fulfilled') setExposure(exposureScore.value);
    if (findings.status === 'fulfilled' && Array.isArray(findings.value)) setRecent(findings.value.slice(0, 6));
    // History is optional decoration: a failure here is not worth an error banner.
    if (hist.status === 'fulfilled' && Array.isArray(hist.value)) setHistory(hist.value);
    const firstFailure = [identities, consents, exposureScore, findings].find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    setLoadError(
      firstFailure
        ? firstFailure.reason instanceof ApiError
          ? firstFailure.reason.message
          : 'Some of your dashboard data could not be loaded. Refresh to try again.'
        : null,
    );
    setLoading(false);
  }, [user.emailVerified]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => {
      alive.current = false;
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
    };
  }, [refresh]);

  const steps: Step[] = [
    { label: 'Verify your email', done: user.emailVerified, href: '/app', cta: 'Check inbox', detail: 'Confirm your address to unlock scans.' },
    { label: 'Build your identity profile', done: signals >= 3, href: '/app/identity', cta: 'Add details', detail: `${Math.min(signals, 3)} of 3 details added.` },
    { label: 'Choose what to scan', done: consentCount > 0, href: '/app/consent', cta: 'Set consent', detail: 'Nothing is scanned without your consent.' },
    { label: 'Add a second factor', done: user.mfaEnabled, href: '/app/security', cta: 'Turn on', detail: 'Authenticator app or passkey.' },
  ];
  const completed = steps.filter((s) => s.done).length;
  const canScan = signals >= 3 && consentCount > 0;
  const onboarding = completed < steps.length;

  /** Follow a scan job to the end. Progress numbers are the API's real source counts. */
  async function follow(jobId: string) {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      if (!alive.current) return;
      const job = await scanApi.status(jobId);
      if (job.progress) setProgress(job.progress);
      if (job.status === 'completed') {
        setScanResult(job.summary);
        return;
      }
      if (job.status === 'failed') throw new ApiError('scan_failed', job.error ?? 'The scan failed. Please try again.');
      if (job.status === 'cancelled') return;
    }
  }

  async function runScan() {
    setScanning(true);
    setError(null);
    setScanResult(null);
    setProgress(null);
    try {
      const started = (await scanApi.start()) as unknown as Partial<ScanSummary> & { jobId?: string; status?: string };
      if (typeof started.found === 'number') setScanResult(started as ScanSummary); // legacy inline response
      else if (started.jobId) await follow(started.jobId);
      await refresh();
    } catch (e) {
      const runningId =
        e instanceof ApiError && e.code === 'scan_in_progress'
          ? (e.details as { jobId?: string } | undefined)?.jobId
          : undefined;
      if (runningId) {
        try {
          await follow(runningId);
          await refresh();
        } catch (inner) {
          setError(inner instanceof ApiError ? inner.message : 'The scan failed. Please try again.');
        }
      } else {
        setError(e instanceof ApiError ? e.message : 'The scan did not start. Please try again.');
      }
    } finally {
      if (alive.current) {
        setScanning(false);
        setProgress(null);
      }
    }
  }

  const score = exposure?.score ?? null;
  const band = score === null ? null : scoreBandFor(score);
  const t = exposure?.totals;
  const first = history[0];
  const last = history[history.length - 1];
  const components: Array<[string, number | null | undefined]> = [
    ['Privacy', exposure?.privacyComponent],
    ['Security', exposure?.securityComponent],
    ['Reputation', exposure?.reputationComponent],
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={firstName ? `Welcome back, ${firstName}` : 'Welcome to TwinID'}
        description={
          onboarding
            ? 'A few steps to go. Each one makes your scan more accurate.'
            : 'Your footprint at a glance. The score counts only findings you confirmed are yours.'
        }
        actions={
          <Button variant={score === null ? 'primary' : 'outline'} onClick={runScan} loading={scanning} disabled={!canScan}>
            {scanning ? 'Scanning' : score === null ? 'Run your first scan' : 'Run scan'}
          </Button>
        }
      />

      {loadError && (
        <Alert tone="error" title="Some data did not load" action={<Button variant="outline" size="sm" onClick={() => void refresh()}>Retry</Button>}>
          {loadError}
        </Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}

      {scanning && (
        <Card>
          <CardContent className="space-y-2 pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">
                {progress && progress.total > 0 ? (
                  <>
                    <span className="font-mono">{progress.checked}</span> of{' '}
                    <span className="font-mono">{progress.total}</span> sources checked
                  </>
                ) : (
                  'Starting the scan'
                )}
              </p>
              {progress?.currentSource && <p className="truncate text-xs text-subtle-foreground">Checking {progress.currentSource}</p>}
            </div>
            {progress && progress.total > 0 && (
              <ProgressBar
                value={progress.checked}
                max={progress.total}
                label="Scan progress"
                valueText={`${progress.checked} of ${progress.total} sources checked`}
                size="lg"
              />
            )}
            <p className="text-xs text-subtle-foreground">You can leave this page; the scan keeps running.</p>
          </CardContent>
        </Card>
      )}

      {scanResult && (
        <Alert tone="success" title={`Scan finished: ${scanResult.found} findings`}>
          {(scanResult.byBand?.very_high ?? 0) + (scanResult.byBand?.high ?? 0)} are very likely you.{' '}
          {scanResult.suppressed > 0 && `We hid ${scanResult.suppressed} that are probably someone else. `}
          <Link href="/app/findings" className="font-medium text-primary underline underline-offset-[3px]">
            Review them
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
          <div className="grid grid-cols-12 gap-3">
            {/* The one hero panel: raised surface, no border. */}
            <Card tone="raised" className="col-span-12 lg:col-span-7">
              <CardHeader>
                <CardTitle variant="label">Protection score</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid items-center gap-5 sm:grid-cols-[148px_minmax(0,1fr)]">
                  <ScoreRing score={score} />
                  <div className="min-w-0">
                    {band ? (
                      <>
                        <p className="text-base font-semibold">{band.label}</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">{band.description} Higher is better.</p>
                      </>
                    ) : (
                      <>
                        <p className="text-base font-semibold">No score yet</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">Run a scan and we will calculate it from what we find.</p>
                      </>
                    )}
                    {score !== null && (
                      <dl className="mt-3 grid gap-2">
                        {components.map(([label, v]) => (
                          <div key={label} className="grid grid-cols-[minmax(0,1fr)_84px_28px] items-center gap-2.5 text-13 text-muted-foreground">
                            <dt>{label}</dt>
                            <dd className="contents">
                              <ProgressBar value={v ?? 0} label={`${label} component`} tone="neutral" size="sm" />
                              <span className="text-right font-mono text-xs text-foreground">{v ?? '—'}</span>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                </div>
                <p className="mt-3 text-xs text-subtle-foreground">
                  The score is one signal. It cannot see sources we could not reach.
                </p>
              </CardContent>
            </Card>

            {onboarding ? (
              <Card className="col-span-12 lg:col-span-5">
                <CardHeader
                  action={
                    <span className="font-mono text-xs text-subtle-foreground">
                      {completed} of {steps.length}
                    </span>
                  }
                >
                  <CardTitle variant="label">Getting started</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <ProgressBar value={completed} max={steps.length} label="Setup progress" valueText={`${completed} of ${steps.length} steps done`} />
                  <ul className="divide-y divide-border">
                    {steps.map((s) => (
                      <li key={s.label} className="flex items-center justify-between gap-3 py-2">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <SeverityBadge level={s.done ? 'resolved' : 'low'} iconOnly className="mt-1">
                            {s.done ? 'Done' : 'To do'}
                          </SeverityBadge>
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{s.label}</p>
                            <p className="text-xs text-subtle-foreground">{s.detail}</p>
                          </div>
                        </div>
                        {!s.done && (
                          <Link href={s.href} className={buttonClasses('outline', 'sm')}>
                            {s.cta}
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ) : (
              <Card className="col-span-12 lg:col-span-5">
                <CardHeader
                  action={
                    first && last && history.length > 1 ? (
                      <span className="font-mono text-xs text-subtle-foreground">
                        {first.score} → {last.score}
                      </span>
                    ) : undefined
                  }
                >
                  <CardTitle variant="label">Score over time</CardTitle>
                </CardHeader>
                <CardContent>
                  {first && last && history.length > 1 ? (
                    <Sparkline
                      data={history.map((h) => h.score)}
                      min={0}
                      max={100}
                      height={110}
                      startLabel={dayFmt.format(new Date(first.computedAt))}
                      endLabel={dayFmt.format(new Date(last.computedAt))}
                      ariaLabel={`Score went from ${first.score} on ${dayFmt.format(new Date(first.computedAt))} to ${last.score} on ${dayFmt.format(new Date(last.computedAt))}`}
                    />
                  ) : (
                    <p className="text-13 text-muted-foreground">The trend appears after your second scan.</p>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Findings" value={t?.total ?? '—'} hint="Everything we matched to you" href="/app/findings" />
            <Kpi
              label="High risk, confirmed yours"
              value={t?.highRiskConfirmed ?? '—'}
              severity={(t?.highRiskConfirmed ?? 0) > 0 ? 'high' : undefined}
              hint="Worth acting on first"
            />
            <Kpi label="Unresolved" value={t?.unresolved ?? '—'} hint="Still visible or not reviewed" />
            <Kpi label="Verified gone" value={t?.removed ?? '—'} hint="Re-checked by us" href="/app/actions" />
          </div>

          <Card>
            <CardHeader
              action={
                <Link href="/app/findings" className={buttonClasses('link')}>
                  All findings
                </Link>
              }
            >
              <CardTitle variant="label">Recent findings</CardTitle>
            </CardHeader>
            {recent.length === 0 ? (
              <CardContent>
                <EmptyState
                  bare
                  title="No findings yet"
                  description={
                    canScan
                      ? 'Run a scan to see where your details appear online.'
                      : 'Add at least three identity details and choose what we may scan. Then you can run your first scan.'
                  }
                />
              </CardContent>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {recent.map((f) => (
                  <li key={f.id}>
                    <Link
                      href="/app/findings"
                      className="row-hover grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 hover:bg-surface-2 sm:grid-cols-[76px_minmax(0,1fr)_auto]"
                    >
                      <SeverityBadge level={severityForFinding(f)} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{f.title ?? 'Public mention'}</span>
                        <span className="block truncate text-xs text-subtle-foreground">
                          {f.sourceName ?? f.sourceType ?? 'Unknown source'}
                        </span>
                      </span>
                      <ConfidenceMeter score={f.confidenceScore} variant="inline" className="max-sm:col-start-2" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
