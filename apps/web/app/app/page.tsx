'use client';

/*
 * Dashboard (/app) — the Overview. Summary before detail: one score hero, one next
 * action, then three small tiles. Every tile loads (and fails) on its own, so one bad
 * request never blanks the page or shows a pretend zero.
 */
import { useCallback, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useAuth } from '../../lib/auth-context';
import { api, DATA_CHANGED_EVENT, type ActionListItem, type ExposureSummary, type FindingListItem } from '../../lib/api';
import { useScan, type UseScan } from '../../lib/use-scan';
import { PageHeader, ProgressBar, buttonClasses } from '../../components/ui';
import { fmtAgo } from './_components/format';
import { ScoreHero } from './_components/score-hero';
import { SetupChecklist, SetupStrip, buildSteps } from './_components/setup-checklist';
import { NextActionTile, RemovalsTile, ReviewTile, TrendTile } from './_components/tiles-bento';
import { useResource } from './_components/tiles';
import { SIGNALS_NEEDED, useSetup } from './_components/use-setup';

function greeting(d = new Date()): string {
  const h = d.getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Header chip while a scan runs: real counts, links to the progress screen. */
function ScanChip({ scan }: { scan: UseScan }) {
  const p = scan.progress;
  const known = p && p.total > 0;
  return (
    <Link
      href="/app/scan"
      className="flex h-8 min-w-[200px] items-center gap-3 rounded-md border border-control px-3 text-13 text-foreground hover:bg-surface-2 [@media(pointer:coarse)]:min-h-11"
    >
      <span className="whitespace-nowrap font-medium">Scanning</span>
      {known ? (
        <>
          <span className="block w-16">
            <ProgressBar
              value={p.checked}
              max={p.total}
              size="sm"
              label="Scan progress"
              valueText={`${p.checked} of ${p.total} sources checked`}
            />
          </span>
          <span className="whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground">
            {p.checked}/{p.total}
          </span>
        </>
      ) : (
        <span className="text-xs text-muted-foreground">starting</span>
      )}
    </Link>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const verified = user.emailVerified;
  const setup = useSetup(verified);
  const scan = useScan({ discover: verified });

  const summary = useResource<ExposureSummary>(
    useCallback(() => api.get<ExposureSummary>('/exposure/summary'), []),
    verified,
    'Your score did not load.',
  );
  const actions = useResource<ActionListItem[]>(
    useCallback(() => api.get<ActionListItem[]>('/actions'), []),
    verified,
    'Removals did not load.',
  );
  const review = useResource<FindingListItem[]>(
    useCallback(() => api.get<FindingListItem[]>('/findings?ownership=unreviewed&limit=3&sort=risk'), []),
    verified,
    'Findings did not load.',
  );

  const { reload: reloadSummary } = summary;
  const { reload: reloadActions } = actions;
  const { reload: reloadReview } = review;
  const { reload: reloadSetup } = setup;
  useEffect(() => {
    const onChanged = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d === 'scan-started' || d === 'scan-started-here') return; // nothing new yet
      void reloadSummary();
      void reloadActions();
      void reloadReview();
      void reloadSetup();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
  }, [reloadSummary, reloadActions, reloadReview, reloadSetup]);

  const consentGranted = setup.consents ? setup.consents.filter((c) => c.granted).length : null;
  const steps = buildSteps({
    emailVerified: verified,
    mfaEnabled: user.mfaEnabled,
    signals: verified ? setup.signals : null,
    consentGranted: verified ? consentGranted : null,
  });
  const setupDone = steps.every((s) => s.done);

  const s = summary.data;
  const hasFindings = (s?.totals.total ?? 0) > 0;
  const hasScore = s?.score !== null && s?.score !== undefined;
  // Show the checklist INSTEAD of empty tiles until there is something to show.
  const showChecklistInsteadOfTiles = !verified || (!setupDone && !!s && !hasFindings && !hasScore);
  // Only call it the "first" scan when we KNOW there is nothing yet (not when the summary failed).
  const firstScan = !!s && !hasFindings && !hasScore && !s.coverage?.lastScanAt;
  const canScan = verified && (setup.signals ?? 0) >= SIGNALS_NEEDED && (consentGranted ?? 0) > 0;

  const description = useMemo(() => {
    if (!verified) return 'Confirm your email to start. Your profile is ready to fill in now.';
    if (s?.coverage?.lastScanAt) {
      const c = s.coverage;
      const unreached = Math.max(0, c.sourcesTotal - c.sourcesChecked);
      return (
        <>
          Last scan {fmtAgo(c.lastScanAt)}.{' '}
          <span className="font-mono tabular-nums">{c.sourcesChecked}</span> of{' '}
          <span className="font-mono tabular-nums">{c.sourcesTotal}</span> sources answered
          {unreached > 0 ? `; ${unreached} will be tried again next time.` : '.'}
        </>
      );
    }
    if (hasFindings || !s) return 'Your footprint at a glance.';
    if (!setupDone) return 'A few steps before your first scan. Each one makes the results more accurate.';
    return 'Ready for your first scan. It checks only the sources you allowed.';
  }, [verified, s, hasFindings, setupDone]);

  const headerAction = scan.isActive ? (
    <ScanChip scan={scan} />
  ) : (
    <Link
      href="/app/scan"
      className={buttonClasses(firstScan && canScan ? 'primary' : 'outline')}
    >
      {firstScan ? 'Run your first scan' : 'Run scan'}
    </Link>
  );

  return (
    <div className="space-y-3">
      <PageHeader
        className="mb-1"
        title={setup.firstName ? `${greeting()}, ${setup.firstName}` : greeting()}
        description={description}
        actions={headerAction}
      />

      {showChecklistInsteadOfTiles ? (
        <div className="grid grid-cols-12 gap-3">
          {verified && (
            <div className="col-span-12 lg:col-span-7">
              <ScoreHero res={summary} />
            </div>
          )}
          <SetupChecklist steps={steps} className={verified ? 'col-span-12 lg:col-span-5' : 'col-span-12 max-w-2xl'} />
        </div>
      ) : (
        <>
          {!setupDone && verified && !setup.loading && <SetupStrip steps={steps} />}
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-12 lg:col-span-7">
              <ScoreHero res={summary} />
            </div>
            <div className="col-span-12 lg:col-span-5">
              <NextActionTile res={summary} />
            </div>
            <div className="col-span-12 md:col-span-6 lg:col-span-4">
              <RemovalsTile res={actions} verified={s?.totals.removedVerified ?? null} />
            </div>
            <div className="col-span-12 md:col-span-6 lg:col-span-4">
              <ReviewTile res={review} total={s?.totals.needsReview ?? null} />
            </div>
            <div className="col-span-12 lg:col-span-4">
              <TrendTile res={summary} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
