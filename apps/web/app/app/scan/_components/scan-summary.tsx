'use client';

import Link from 'next/link';
import type { ScanJobView, ScanResultSummary } from '../../../../lib/api';
import { CONFIDENCE_BANDS } from '../../../../lib/severity';
import { Alert, Card, CardContent, CardHeader, CardTitle, Kpi, ProgressBar } from '../../../../components/ui';
import { plural } from '../../_components/format';

const BAND_ORDER = ['very_high', 'high', 'medium', 'low'] as const;

/** Calm result of a finished scan: what's new, how sure we are, what we hid, what didn't answer. */
export function ScanSummaryView({ job, summary }: { job: ScanJobView | null; summary: ScanResultSummary | null }) {
  if (!summary) {
    return (
      <Alert tone="info" title="The scan finished">
        It did not report a summary. Your findings list is up to date.
      </Alert>
    );
  }
  const checked = job?.progress?.checked ?? null;
  const total = job?.progress?.total ?? null;
  const bandMax = Math.max(1, ...BAND_ORDER.map((b) => summary.byBand?.[b] ?? 0));
  const errors = Array.isArray(summary.errors) ? summary.errors : [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="New findings"
          value={summary.found}
          hint={summary.found === 0 ? 'Nothing new since your last scan' : 'Waiting for your review'}
        />
        <Kpi label="Reappeared" value={summary.reappeared ?? 0} hint="Were gone, found again" />
        <Kpi label="Hidden as likely not you" value={summary.suppressed} hint="Kept out of your list" />
        <Kpi label="Already known" value={summary.deduped} hint="Matched an existing finding" />
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle variant="label">New findings by how sure we are it is you</CardTitle>
          </CardHeader>
          <CardContent>
            {summary.found === 0 ? (
              <p className="text-13 text-muted-foreground">
                No new matches this time. We keep monitoring and tell you if something appears.
              </p>
            ) : (
              <dl className="grid gap-2.5">
                {BAND_ORDER.map((b) => {
                  const n = summary.byBand?.[b] ?? 0;
                  const label = CONFIDENCE_BANDS.find((x) => x.band === b)?.label ?? b;
                  return (
                    <div key={b} className="grid grid-cols-[minmax(0,1fr)_96px_32px] items-center gap-3 text-13">
                      <dt className="truncate text-muted-foreground">{label}</dt>
                      <dd className="contents">
                        <ProgressBar value={n} max={bandMax} size="sm" tone="neutral" label={`${label}: ${n}`} />
                        <span className="text-right font-mono tabular-nums text-foreground">{n}</span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle variant="label">Coverage</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-13">
            {checked !== null && total ? (
              <p className="text-foreground">
                <span className="font-mono tabular-nums">{checked}</span> of{' '}
                <span className="font-mono tabular-nums">{total}</span> planned source checks answered.
              </p>
            ) : (
              <p className="text-muted-foreground">Source counts were not recorded for this scan.</p>
            )}
            {summary.partial || errors.length > 0 ? (
              <>
                <p className="text-muted-foreground">
                  {errors.length > 0 ? `${plural(errors.length, 'source')} did not answer.` : 'Some sources did not answer.'} What they hold is not in this result; the next
                  scan tries them again.
                </p>
                {errors.length > 0 && (
                  <ul className="space-y-1 text-xs text-subtle-foreground">
                    {errors.slice(0, 6).map((e, i) => (
                      <li key={i} className="flex gap-2">
                        <span aria-hidden className="text-high">
                          ▲
                        </span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{e}</span>
                      </li>
                    ))}
                    {errors.length > 6 && <li>and {errors.length - 6} more</li>}
                  </ul>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">Every source answered.</p>
            )}
            <p className="pt-1 text-xs text-subtle-foreground">
              Protection score after this scan: <span className="font-mono tabular-nums text-foreground">{summary.exposureScore}</span>{' '}
              of 100. <Link href="/app" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">See what changed</Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
