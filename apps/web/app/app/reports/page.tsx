'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Alert } from '../../../components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Table, THead, TBody, TR, TH, TD } from '../../../components/ui/table';
import { EmptyState } from '../../../components/ui/empty-state';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn, safeHref } from '../../../lib/utils';

interface TopRisk {
  id: string;
  title: string | null;
  riskScore: number;
  sourceUrl: string;
}

interface ExposureTrend {
  current: number | null;
  previous: number | null;
  delta: number | null;
}

interface WeeklyReport {
  newFindings: number;
  topRisks: TopRisk[];
  actionsCompleted: number;
  exposure: ExposureTrend;
  generatedAt: string;
}

// Severity reads at a glance: high risk is danger, mid is warning, low is neutral.
function riskTone(score: number): 'danger' | 'warning' | 'neutral' {
  if (score >= 67) return 'danger';
  if (score >= 34) return 'warning';
  return 'neutral';
}
const RISK_LABEL: Record<'danger' | 'warning' | 'neutral', string> = {
  danger: 'High',
  warning: 'Medium',
  neutral: 'Low',
};

export default function ReportsPage() {
  const { user } = useAuth();
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    try {
      setReport(await api.get<WeeklyReport>('/reports/weekly'));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load your weekly digest.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
  }, [load]);

  async function emailDigest() {
    setSending(true);
    setError(null);
    setSent(false);
    try {
      await api.post('/reports/weekly/send');
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not email your digest.');
    } finally {
      setSending(false);
    }
  }

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Your weekly digest unlocks once your email is confirmed.
      </Alert>
    );
  }

  const exposure = report?.exposure;
  const score = exposure?.current ?? null;
  const scoreTone = score === null ? 'neutral' : score >= 70 ? 'success' : score >= 40 ? 'warning' : 'danger';

  // Exposure trend — never colour-only (a11y): arrow glyph + signed text.
  let trend: { glyph: string; text: string; tone: 'success' | 'danger' | 'neutral' };
  const delta = exposure?.delta ?? null;
  if (!exposure || score === null) {
    trend = { glyph: '–', text: 'No score yet', tone: 'neutral' };
  } else if (delta === null || delta === 0) {
    trend = { glyph: '→', text: 'No change', tone: 'neutral' };
  } else if (delta > 0) {
    trend = { glyph: '↑', text: `+${delta} safer`, tone: 'success' };
  } else {
    trend = { glyph: '↓', text: `${delta} more exposed`, tone: 'danger' };
  }

  const highCount = report?.topRisks.filter((r) => r.riskScore >= 67).length ?? 0;
  const mediumCount = report?.topRisks.filter((r) => r.riskScore >= 34 && r.riskScore < 67).length ?? 0;
  const lowCount = report?.topRisks.filter((r) => r.riskScore < 34).length ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Your weekly digest — what changed across your digital presence in the last 7 days.
          </p>
        </div>
        <Button onClick={emailDigest} loading={sending} disabled={loading || !report}>
          Email me this digest
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {sent && <Alert tone="success" title="Digest sent">Check your inbox for this week&apos;s digest.</Alert>}

      {loading ? (
        <LoadingRows variant="stats" />
      ) : !report ? (
        <EmptyState
          title="No digest yet"
          description="Run a scan to start tracking your weekly changes."
          action={
            <Link href="/app/findings" className={buttonClasses('primary', 'sm')}>
              View findings
            </Link>
          }
        />
      ) : (
        <>
          {/* KPI row */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi
              label="Exposure score"
              value={score ?? '—'}
              suffix={score !== null ? '/100' : undefined}
              bar={score}
              barTone={scoreTone}
            />
            <Kpi label="New findings" value={report.newFindings} accent={report.newFindings > 0 ? 'danger' : undefined} />
            <Kpi
              label="Actions done"
              value={report.actionsCompleted}
              accent={report.actionsCompleted > 0 ? 'success' : undefined}
            />
            <Kpi label="Top risks" value={report.topRisks.length} />
          </div>

          {/* Main grid */}
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="min-w-0 xl:col-span-2">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Your top risks</CardTitle>
                  <Link href="/app/findings" className={buttonClasses('outline', 'sm')}>
                    View all
                  </Link>
                </div>
                <CardDescription>Highest-risk findings you have confirmed as yours.</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {report.topRisks.length === 0 ? (
                  <p className="px-4 pb-4 text-sm text-muted-foreground">
                    None of your confirmed findings are high risk right now.
                  </p>
                ) : (
                  <Table>
                    <THead>
                      <TR>
                        <TH className="w-8">#</TH>
                        <TH>Finding</TH>
                        <TH className="text-right">Risk</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {report.topRisks.map((r, i) => {
                        const tone = riskTone(r.riskScore);
                        return (
                          <TR key={r.id} className="row-hover hover:bg-muted/60">
                            <TD className="text-xs font-medium tabular-nums text-muted-foreground">{i + 1}</TD>
                            <TD>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">{r.title ?? 'Untitled finding'}</p>
                                <a
                                  href={safeHref(r.sourceUrl)}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  className="block truncate text-xs text-muted-foreground underline decoration-dotted"
                                >
                                  {r.sourceUrl}
                                </a>
                              </div>
                            </TD>
                            <TD className="text-right">
                              <div className="flex items-center justify-end gap-2">
                                <span className="text-xs tabular-nums text-muted-foreground">{r.riskScore}/100</span>
                                <Badge tone={tone}>{RISK_LABEL[tone]}</Badge>
                              </div>
                            </TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            {/* Secondary panel — fills the lower half */}
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle>This week at a glance</CardTitle>
                <CardDescription>Exposure trend and risk mix.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Exposure trend</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight">
                    {score === null ? '—' : score}
                    {score !== null && <span className="text-base font-medium text-muted-foreground">/100</span>}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                    <span aria-hidden>{trend.glyph}</span>
                    <Badge tone={trend.tone}>{trend.text}</Badge>
                    <span className="text-muted-foreground">vs last week</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Risk breakdown</p>
                  <ul className="divide-y divide-border">
                    <RiskRow label="High" tone="danger" count={highCount} />
                    <RiskRow label="Medium" tone="warning" count={mediumCount} />
                    <RiskRow label="Low" tone="neutral" count={lowCount} />
                  </ul>
                </div>

                <Link
                  href="/app/findings"
                  className={cn(buttonClasses('outline', 'sm'), 'w-full')}
                >
                  Review all findings
                </Link>
              </CardContent>
            </Card>
          </div>

          <p className="text-xs text-muted-foreground">
            Generated {new Date(report.generatedAt).toLocaleString()}.
          </p>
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

function RiskRow({
  label,
  tone,
  count,
}: {
  label: string;
  tone: 'danger' | 'warning' | 'neutral';
  count: number;
}) {
  return (
    <li className="flex items-center justify-between py-2 text-sm">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            tone === 'danger' ? 'bg-destructive' : tone === 'warning' ? 'bg-warning' : 'bg-muted-foreground/40',
          )}
        />
        <span className="text-muted-foreground">{label}</span>
      </div>
      <Badge tone={count > 0 ? tone : 'neutral'} glyph={false}>
        {count}
      </Badge>
    </li>
  );
}
