'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  reportsApi,
  type ActionListItem,
  type ExposureHistoryPoint,
  type ExposureSummary,
  type FindingListItem,
  type WeeklyReport,
} from '../../../lib/api';
import { scoreBandFor, severityForRisk } from '../../../lib/severity';
import { normalizeRemovalStatus } from '../../../lib/removal-status';
import { safeHref } from '../../../lib/utils';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Kpi,
  LoadingRows,
  PageHeader,
  SeverityBadge,
  Skeleton,
  Sparkline,
  StatusPill,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  buttonClasses,
  useToast,
} from '../../../components/ui';
import { ChangeList, ChangeRow, Glyphs } from './_components/change-list';
import { VerifyGate } from '../alerts/_components/verify-gate';

const IN_FLIGHT = new Set(['awaiting_response', 'broker_says_removed', 'broker_says_no_record', 'still_present', 'submitting', 'not_submitted']);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function fmtShort(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : shortDate.format(d);
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

interface Extras {
  history: ExposureHistoryPoint[] | null;
  summary: ExposureSummary | null;
  actions: ActionListItem[] | null;
  newest: FindingListItem[] | null;
}

export default function ReportsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [extras, setExtras] = useState<Extras>({ history: null, summary: null, actions: null, newest: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [weekly, history, summary, actions, newest] = await Promise.allSettled([
      reportsApi.weekly(),
      reportsApi.history(),
      reportsApi.summary(),
      reportsApi.actions(),
      reportsApi.newest(),
    ]);
    if (weekly.status === 'fulfilled') setReport(weekly.value);
    else setError(weekly.reason instanceof ApiError ? weekly.reason.message : 'We could not build your report.');
    setExtras({
      history: history.status === 'fulfilled' ? history.value : null,
      summary: summary.status === 'fulfilled' ? summary.value : null,
      actions: actions.status === 'fulfilled' ? actions.value : null,
      newest: newest.status === 'fulfilled' ? newest.value : null,
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    if (user.emailVerified) void load();
    else setLoading(false);
  }, [user.emailVerified, load]);

  async function emailReport() {
    setSending(true);
    try {
      await reportsApi.send();
      toast({ tone: 'success', title: 'Report emailed', description: `We sent this week's report to ${user.email}.` });
    } catch (e) {
      toast({
        tone: 'error',
        title: 'The report was not sent',
        description: e instanceof ApiError ? e.message : 'Check your connection and try again.',
      });
    } finally {
      setSending(false);
    }
  }

  const removals = useMemo(
    () => (extras.actions ?? []).filter((a) => a.actionType === 'request_removal'),
    [extras.actions],
  );
  // A listing that came back is not fixed, whatever its last verification said.
  const fixed = useMemo(
    () =>
      removals.filter(
        (a) => normalizeRemovalStatus(a.displayStatus) === 'verified_gone' && a.finding?.findingStatus !== 'reappeared',
      ),
    [removals],
  );
  const inFlight = useMemo(
    () =>
      removals.filter(
        (a) => IN_FLIGHT.has(normalizeRemovalStatus(a.displayStatus)) && a.finding?.findingStatus !== 'reappeared',
      ),
    [removals],
  );
  const cameBack = useMemo(
    () =>
      removals.filter(
        (a) => normalizeRemovalStatus(a.displayStatus) === 'reappeared' || a.finding?.findingStatus === 'reappeared',
      ),
    [removals],
  );
  const newThisWeek = useMemo(() => {
    const since = Date.now() - WEEK_MS;
    return (extras.newest ?? []).filter((f) => +new Date(f.discoveredAt) >= since);
  }, [extras.newest]);

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Weekly report" description="What changed across your footprint in the last 7 days." />
        <VerifyGate feature="reports" reason="Your report is built from scans of your profile, which need a confirmed email." />
      </div>
    );
  }

  const score = report?.exposure.current ?? null;
  const delta = report?.exposure.delta ?? null;
  const band = score !== null ? scoreBandFor(score) : null;
  const points = (extras.history ?? []).slice(-40);
  const first = points[0];
  const last = points[points.length - 1];

  const scoreSentence =
    score === null
      ? 'You do not have a protection score yet. Run a scan to start tracking changes.'
      : delta === null || delta === 0
        ? 'The same as last week. Higher is better.'
        : `${delta > 0 ? 'Up' : 'Down'} ${Math.abs(delta)} from last week. Higher is better.`;

  return (
    <div className="space-y-5 print:space-y-4 print:text-[12px]">

      <PageHeader
        title="Weekly report"
        description={
          report ? (
            <>
              What changed in the last 7 days. Generated{' '}
              <time dateTime={report.generatedAt} className="font-mono tabular-nums">
                {longDate.format(new Date(report.generatedAt))}
              </time>
              .
            </>
          ) : (
            'What changed across your footprint in the last 7 days.'
          )
        }
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()} disabled={!report}>
              Print
            </Button>
            <Button onClick={emailReport} loading={sending} disabled={!report}>
              Email me this report
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <LoadingRows variant="stats" />
          <div className="grid gap-3 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-40 rounded-lg" />
            ))}
          </div>
        </div>
      ) : error || !report ? (
        <Alert
          tone="error"
          title="We could not build your report"
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {error ?? 'Nothing came back. Try again.'}
        </Alert>
      ) : (
        <div className="report-print space-y-5 print:space-y-4">
          {/* Hero: the one-paragraph narrative + score trend. */}
          <Card tone="raised" className="print:border print:border-black/20">
            <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)] md:items-center">
              <div className="min-w-0">
                <p className="text-13 font-medium text-muted-foreground">Protection score</p>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p className="font-mono text-score font-medium tabular-nums text-foreground">
                    {score ?? '—'}
                    {score !== null && <span className="ml-1 text-sm font-normal text-subtle-foreground">/100</span>}
                  </p>
                  {band && <span className="text-sm font-medium text-foreground">{band.label}</span>}
                  {delta !== null && delta !== 0 && (
                    <span className={delta > 0 ? 'font-mono text-13 text-resolved' : 'font-mono text-13 text-high'}>
                      <span aria-hidden>{delta > 0 ? '▲' : '▼'} </span>
                      {delta > 0 ? '+' : ''}
                      {delta} this week
                    </span>
                  )}
                </div>
                <p className="mt-3 text-base text-foreground">{scoreSentence}</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  {[
                    fixed.length > 0 && `${plural(fixed.length, 'listing')} verified gone after we re-checked`,
                    inFlight.length > 0 && `${plural(inFlight.length, 'removal request')} in progress`,
                    `${plural(report.newFindings, 'new result')} this week`,
                    cameBack.length > 0 && `${plural(cameBack.length, 'listing')} came back`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  .
                </p>
                {extras.summary?.nextAction && (
                  <p className="mt-3 text-13 text-muted-foreground">
                    <span className="font-medium text-foreground">Next step:</span> {extras.summary.nextAction.title}.{' '}
                    <Link href={extras.summary.nextAction.href} className="font-medium text-primary hover:underline print:hidden">
                      Open
                    </Link>
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <div className="mb-1 flex items-baseline justify-between text-13">
                  <span className="text-muted-foreground">Score after each scan</span>
                  {first && last && (
                    <span className="font-mono text-xs tabular-nums text-subtle-foreground">
                      {first.score} → {last.score}
                    </span>
                  )}
                </div>
                {points.length >= 2 && first && last ? (
                  <Sparkline
                    data={points.map((p) => p.score)}
                    min={0}
                    max={100}
                    height={80}
                    startLabel={fmtShort(first.computedAt) ?? undefined}
                    endLabel={fmtShort(last.computedAt) ?? undefined}
                    ariaLabel={`Protection score went from ${first.score} on ${fmtShort(first.computedAt)} to ${last.score} on ${fmtShort(last.computedAt)}, across ${points.length} scans.`}
                  />
                ) : (
                  <p className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                    {extras.history === null ? 'We could not load the score history.' : 'The trend appears after your second scan.'}
                  </p>
                )}
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="New this week" value={report.newFindings} hint="Results found in the last 7 days" />
            <Kpi
              label="Removals in progress"
              value={extras.actions ? inFlight.length + cameBack.length : '—'}
              hint={extras.actions ? 'Requests waiting on a broker or a re-check' : 'Could not load'}
            />
            <Kpi
              label="Verified gone"
              value={extras.actions ? fixed.length : '—'}
              hint={extras.actions ? 'We re-checked and your details were gone' : 'Could not load'}
            />
            <Kpi
              label="Came back"
              value={extras.actions ? cameBack.length : '—'}
              severity={cameBack.length > 0 ? 'high' : undefined}
              severityLabel="Reappeared"
              hint={extras.actions ? 'Listings that returned after removal' : 'Could not load'}
            />
          </div>

          <section aria-labelledby="changed-title" className="space-y-3">
            <h2 id="changed-title" className="text-sm font-semibold text-foreground">
              What changed
            </h2>
            {extras.actions === null && (
              <Alert tone="warning">We could not load your removal requests, so Fixed and In progress are missing.</Alert>
            )}
            <div className="grid gap-3 lg:grid-cols-3 lg:items-start print:grid-cols-3">
              <ChangeList
                title="Fixed"
                glyph={Glyphs.fixed}
                count={extras.actions ? fixed.length : null}
                sentence={
                  fixed.length > 0
                    ? 'We re-checked these pages and your details were no longer there. We keep watching in case they return.'
                    : 'Nothing verified gone yet. When a broker acts on a request, we re-check the page and show the result here.'
                }
                more={fixed.length > 4 ? { href: '/app/actions', label: `All ${fixed.length} in Actions` } : undefined}
              >
                {fixed.slice(0, 4).map((a) => (
                  <ChangeRow
                    key={a.id}
                    title={a.finding?.title ?? (a.finding ? hostOf(a.finding.sourceUrl) : 'Removal request')}
                    meta={fmtShort(a.lastCheckedAt) ? `Re-checked ${fmtShort(a.lastCheckedAt)}` : undefined}
                    aside={<StatusPill status="verified_gone" />}
                  />
                ))}
              </ChangeList>

              <ChangeList
                title="In progress"
                glyph={Glyphs.progress}
                count={extras.actions ? inFlight.length + cameBack.length : null}
                sentence={
                  inFlight.length + cameBack.length > 0
                    ? cameBack.length > 0
                      ? 'Listings that came back after removal, and requests waiting on a broker or a re-check.'
                      : 'Requests that are waiting on a broker, or that we still need to re-check.'
                    : 'No removal requests are open right now.'
                }
                more={{ href: '/app/actions', label: 'Open Actions' }}
              >
                {[...cameBack, ...inFlight].slice(0, 4).map((a) => (
                  <ChangeRow
                    key={a.id}
                    title={a.finding?.title ?? (a.finding ? hostOf(a.finding.sourceUrl) : 'Removal request')}
                    meta={
                      a.dayOfDeadline && a.deadlineDays
                        ? `Day ${a.dayOfDeadline} of ${a.deadlineDays}${a.overdue ? ' · overdue' : ''}`
                        : (fmtShort(a.submittedAt) && `Sent ${fmtShort(a.submittedAt)}`) || undefined
                    }
                    aside={
                      <StatusPill
                        status={a.finding?.findingStatus === 'reappeared' ? 'reappeared' : a.displayStatus}
                      />
                    }
                  />
                ))}
              </ChangeList>

              <ChangeList
                title="New"
                glyph={Glyphs.added}
                count={report.newFindings}
                sentence={
                  report.newFindings > 0
                    ? `${plural(report.newFindings, 'result')} turned up in the last 7 days. Review them to decide which are you.`
                    : 'Nothing new turned up in the last 7 days.'
                }
                more={
                  report.newFindings > 0
                    ? { href: '/app/findings?ownership=unreviewed&sort=newest', label: 'Review new results' }
                    : undefined
                }
              >
                {newThisWeek.slice(0, 4).map((f) => (
                  <ChangeRow
                    key={f.id}
                    title={f.title ?? hostOf(f.sourceUrl)}
                    href={`/app/findings?finding=${encodeURIComponent(f.id)}`}
                    meta={f.confidenceLabel ?? f.sourceName ?? undefined}
                    aside={<SeverityBadge level={severityForRisk(f.riskScore)} />}
                  />
                ))}
              </ChangeList>
            </div>
          </section>

          <Card className="print:break-inside-avoid">
            <CardHeader
              action={
                <Link href="/app/findings?ownership=mine&sort=risk" className={buttonClasses('ghost', 'sm', 'print:hidden')}>
                  All confirmed results
                </Link>
              }
            >
              <CardTitle>Top risks</CardTitle>
              <p className="text-13 text-muted-foreground">The highest-risk results you confirmed are yours.</p>
            </CardHeader>
            <CardContent className="p-0">
              {report.topRisks.length === 0 ? (
                <EmptyState
                  bare
                  title="No confirmed results yet"
                  description="Top risks appear once you confirm which results are you."
                  action={
                    <Link href="/app/findings?ownership=unreviewed" className={buttonClasses('outline', 'sm')}>
                      Review results
                    </Link>
                  }
                />
              ) : (
                <Table>
                  <THead>
                    <TR>
                      <TH className="hidden w-10 sm:table-cell">#</TH>
                      <TH>Result</TH>
                      <TH>Risk</TH>
                      <TH numeric className="hidden sm:table-cell">Score</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {report.topRisks.map((r, i) => (
                      <TR key={r.id}>
                        <TD className="hidden font-mono text-xs tabular-nums text-subtle-foreground sm:table-cell">{i + 1}</TD>
                        <TD className="max-w-0">
                          <Link
                            href={`/app/findings?finding=${encodeURIComponent(r.id)}`}
                            className="block truncate text-13 font-medium text-foreground hover:underline"
                          >
                            {r.title ?? 'Untitled result'}
                          </Link>
                          <a
                            href={safeHref(r.sourceUrl)}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="block truncate font-mono text-xs text-muted-foreground hover:text-foreground"
                          >
                            {hostOf(r.sourceUrl)}
                          </a>
                        </TD>
                        <TD>
                          <SeverityBadge level={severityForRisk(r.riskScore)} />
                        </TD>
                        <TD numeric className="hidden text-muted-foreground sm:table-cell">
                          {r.riskScore}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <p className="text-xs text-subtle-foreground">
            The score only counts results you confirmed are yours and the sources we could reach. It is one signal, not
            a guarantee. Removal outcomes are decided by each site; we re-check and show you what we find.
          </p>
        </div>
      )}
      {/* Print: drop the app shell and print dark-on-white whatever the theme. */}
      <style>{`@media print {
        aside, body header, [role="region"][aria-label="Notifications"] { display: none !important; }
        html, body, main { background: white !important; }
        .report-print, .report-print * { color: black !important; background: transparent !important; box-shadow: none !important; }
        .report-print svg path, .report-print svg circle { stroke: currentColor; }
      }`}</style>
    </div>
  );
}
