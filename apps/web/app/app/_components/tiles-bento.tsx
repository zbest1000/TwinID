'use client';

import Link from 'next/link';
import type { ActionListItem, ExposureSummary, FindingListItem } from '../../../lib/api';
import { REMOVAL_STATUS } from '../../../lib/removal-status';
import { severityForFinding } from '../../../lib/severity';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  SeverityBadge,
  SeverityGlyph,
  Skeleton,
  Sparkline,
  StatusPill,
  buttonClasses,
} from '../../../components/ui';
import { fmtAgeShort, fmtDay, plural } from './format';
import { RowsSkeleton, TileError, type Resource } from './tiles';

const linkCls = buttonClasses('link');

// ── Next best action ────────────────────────────────────────────────────────────

export function NextActionTile({ res }: { res: Resource<ExposureSummary> }) {
  const s = res.data;
  const a = s?.nextAction ?? null;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader action={a ? <SeverityBadge level={a.severity} /> : undefined}>
        <CardTitle variant="label">Next best action</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {res.loading && !s ? (
          <div role="status" aria-busy="true" className="space-y-3">
            <span className="sr-only">Loading…</span>
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : !s ? (
          <TileError message={res.error ?? 'This did not load.'} onRetry={() => void res.reload()} />
        ) : a ? (
          <>
            <p className="text-base font-medium text-foreground">{a.title}</p>
            <p className="mt-2 text-13 text-muted-foreground">{a.detail}</p>
            <div className="mt-auto flex flex-wrap gap-2 pt-5">
              <Link href={a.href} className={buttonClasses('primary', 'lg')}>
                {a.kind === 'request_removal'
                  ? 'Review the request'
                  : a.kind === 'review_findings'
                    ? 'Start reviewing'
                    : a.kind === 'change_password'
                      ? 'See the steps'
                      : a.kind === 'protect_government_id'
                        ? 'Protect your identity'
                        : 'Open'}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-base font-medium text-foreground">
              <SeverityGlyph level="resolved" />
              Nothing urgent
            </p>
            <p className="mt-2 text-13 text-muted-foreground">
              {s.totals.needsReview > 0
                ? `When you have a few minutes, look through the ${plural(s.totals.needsReview, 'possible match', 'possible matches')}. Each one you confirm or dismiss makes your score more accurate.`
                : 'Everything we found has a decision. We keep monitoring and tell you if something new turns up.'}
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-5">
              {s.totals.needsReview > 0 ? (
                <Link href="/app/findings?ownership=unreviewed" className={buttonClasses('outline', 'lg')}>
                  Review matches
                </Link>
              ) : (
                <Link href="/app/scan" className={buttonClasses('outline', 'lg')}>
                  Run a scan
                </Link>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ── Removals in flight ──────────────────────────────────────────────────────────

const DONE = new Set(['verified_gone', 'not_requested', 'not_applicable']);
const PRIORITY: Record<string, number> = {
  reappeared: 0,
  still_present: 1,
  broker_declined: 2,
  awaiting_response: 3,
  broker_says_removed: 4,
  broker_says_no_record: 5,
  unverifiable: 6,
  submitting: 7,
  not_submitted: 8,
};

export function inFlight(actions: ActionListItem[]): ActionListItem[] {
  return actions
    .filter((a) => a.actionType === 'request_removal' && !DONE.has(a.displayStatus))
    .sort((a, b) => {
      const pa = (a.overdue ? -0.5 : 0) + (PRIORITY[a.displayStatus] ?? 9);
      const pb = (b.overdue ? -0.5 : 0) + (PRIORITY[b.displayStatus] ?? 9);
      if (pa !== pb) return pa - pb;
      return (a.deadlineAt ?? '9').localeCompare(b.deadlineAt ?? '9');
    });
}

function ActionState({ a }: { a: ActionListItem }) {
  if (a.displayStatus === 'awaiting_response' && a.dayOfDeadline !== null && a.deadlineDays) {
    return (
      <span className={a.overdue ? 'font-mono text-xs text-high' : 'font-mono text-xs text-subtle-foreground'}>
        {a.overdue && <span aria-hidden>▲ </span>}
        day {a.dayOfDeadline} of {a.deadlineDays}
        {a.overdue && <span className="sr-only"> (past the deadline)</span>}
      </span>
    );
  }
  if (a.displayStatus in REMOVAL_STATUS) return <StatusPill status={a.displayStatus} />;
  return <Badge>{a.displayLabel}</Badge>;
}

function brokerName(a: ActionListItem): string {
  const t = a.finding?.title?.replace(/\s+listing$/i, '').trim();
  if (t) return t;
  try {
    return a.finding ? new URL(a.finding.sourceUrl).hostname : 'Removal request';
  } catch {
    return 'Removal request';
  }
}

export function RemovalsTile({ res, verified }: { res: Resource<ActionListItem[]>; verified: number | null }) {
  const list = res.data ? inFlight(res.data) : null;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        action={
          list && list.length > 0 ? (
            <Link href="/app/actions" className={linkCls}>
              All {list.length}
            </Link>
          ) : undefined
        }
      >
        <CardTitle variant="label">Removals in flight</CardTitle>
      </CardHeader>
      <CardContent className="flex-1">
        {res.loading && !list ? (
          <RowsSkeleton />
        ) : !list ? (
          <TileError message={res.error ?? 'Removals did not load.'} onRetry={() => void res.reload()} />
        ) : list.length === 0 ? (
          <div className="py-1">
            <p className="text-13 text-foreground">No removal requests waiting.</p>
            <p className="mt-1 text-13 text-muted-foreground">
              {verified ? `${plural(verified, 'removal')} verified gone so far. ` : ''}
              When you request a removal, its deadline and our re-checks show up here.
            </p>
            <Link href="/app/actions" className={`${linkCls} mt-2`}>
              Open removals
            </Link>
          </div>
        ) : (
          <ul className="-my-1 divide-y divide-border">
            {list.slice(0, 3).map((a) => (
              <li key={a.id}>
                <Link
                  href="/app/actions"
                  className="row-hover -mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-surface-2"
                >
                  <span className="min-w-0 truncate text-sm text-foreground">{brokerName(a)}</span>
                  <ActionState a={a} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ── Needs your call ─────────────────────────────────────────────────────────────

export function ReviewTile({ res, total }: { res: Resource<FindingListItem[]>; total: number | null }) {
  const list = res.data;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        action={
          list && list.length > 0 ? (
            <Link href="/app/findings?ownership=unreviewed" className={linkCls}>
              Review{total ? ` ${total}` : ''}
            </Link>
          ) : undefined
        }
      >
        <CardTitle variant="label">Needs your call</CardTitle>
      </CardHeader>
      <CardContent className="flex-1">
        {res.loading && !list ? (
          <RowsSkeleton />
        ) : !list ? (
          <TileError message={res.error ?? 'Findings did not load.'} onRetry={() => void res.reload()} />
        ) : list.length === 0 ? (
          <div className="py-1">
            <p className="flex items-center gap-2 text-13 text-foreground">
              <SeverityGlyph level="resolved" />
              You are all caught up.
            </p>
            <p className="mt-1 text-13 text-muted-foreground">New possible matches from your next scan will wait here for you.</p>
          </div>
        ) : (
          <ul className="-my-1 divide-y divide-border">
            {list.map((f) => {
              const level = severityForFinding(f);
              return (
                <li key={f.id}>
                  <Link
                    href={`/app/findings?finding=${encodeURIComponent(f.id)}`}
                    className="row-hover -mx-2 grid min-h-11 grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-md px-2 py-2 hover:bg-surface-2"
                  >
                    <SeverityGlyph level={level} title={f.riskLabel ?? `${level} risk`} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-foreground">{f.title ?? 'Public mention'}</span>
                      <span className="block truncate text-xs text-subtle-foreground">
                        {f.sourceName ?? f.sourceType ?? 'Unknown source'}
                        {f.confidenceLabel ? ` · ${f.confidenceLabel}` : ''}
                      </span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-subtle-foreground">
                      <span className="sr-only">found </span>
                      {fmtAgeShort(f.discoveredAt)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ── Score trend ─────────────────────────────────────────────────────────────────

export function TrendTile({ res }: { res: Resource<ExposureSummary> }) {
  const s = res.data;
  const h = (s?.history ?? []).filter((p) => Number.isFinite(p.score));
  const first = h[0];
  const last = h[h.length - 1];
  const enough = h.length >= 2 && first && last;
  return (
    <Card className="flex h-full flex-col">
      <CardHeader
        action={
          enough ? (
            <span className="font-mono text-xs tabular-nums text-subtle-foreground">
              {first.score} → {last.score}
            </span>
          ) : undefined
        }
      >
        <CardTitle variant="label">Score trend</CardTitle>
      </CardHeader>
      <CardContent className="flex-1">
        {res.loading && !s ? (
          <Skeleton className="h-[88px] w-full" />
        ) : !s ? (
          <TileError message={res.error ?? 'The trend did not load.'} onRetry={() => void res.reload()} />
        ) : enough ? (
          <Sparkline
            data={h.map((p) => p.score)}
            min={0}
            max={100}
            height={88}
            startLabel={fmtDay(first.date)}
            endLabel={fmtDay(last.date)}
            ariaLabel={`Protection score went from ${first.score} on ${fmtDay(first.date)} to ${last.score} on ${fmtDay(last.date)}`}
          />
        ) : (
          <div className="py-1">
            <p className="text-13 text-foreground">The trend starts after your next scan.</p>
            <p className="mt-1 text-13 text-muted-foreground">
              {last
                ? `One reading so far: ${last.score} on ${fmtDay(last.date)}. We draw a line once there are two.`
                : 'We record a reading each time your score is calculated and draw a line once there are two.'}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
