'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { useScan } from '../../../lib/use-scan';
import { Alert, Button, ConfirmDialog, PageHeader, Skeleton, buttonClasses, useToast } from '../../../components/ui';
import { fmtTime, plural } from '../_components/format';
import { useSetup } from '../_components/use-setup';
import { PrereqList, ScanScope, scanPrereqs } from './_components/scan-idle';
import { ScanHistory } from './_components/scan-history';
import { ScanRunning } from './_components/scan-running';
import { ScanSummaryView } from './_components/scan-summary';

export default function ScanPage() {
  const { user } = useAuth();
  const scan = useScan({ discover: true });
  const setup = useSetup(user.emailVerified);
  const { toast } = useToast();
  const [confirmCancel, setConfirmCancel] = useState(false);

  const { status, progress, summary, job } = scan;
  const prereqs = scanPrereqs(setup, user.emailVerified);
  const ready = prereqs.length === 0 && !setup.loading;
  const running = status === 'queued' || status === 'running' || status === 'starting';
  const total = progress?.total ?? 0;
  const checked = progress?.checked ?? 0;

  async function doCancel() {
    await scan.cancel();
    toast({
      tone: 'success',
      title: 'Scan cancelled',
      description: 'Findings saved before you cancelled are kept. You can start a new scan any time.',
    });
  }

  const startButton = (label = 'Start scan') => (
    <Button onClick={() => void scan.start()} loading={status === 'starting'} disabled={!ready || status === 'starting'}>
      {label}
    </Button>
  );

  // ── Header per state ──
  let title = 'Scan';
  let description: React.ReactNode =
    'Check the sources you allowed for your details. We show you what we find; nothing is contacted or sent.';
  let actions: React.ReactNode = startButton();

  if (scan.resolving) {
    actions = null;
  } else if (running) {
    title = 'Scan in progress';
    description =
      total > 0 ? (
        <>
          <span className="font-mono tabular-nums">{checked}</span> of <span className="font-mono tabular-nums">{total}</span>{' '}
          sources checked. You can leave this page; the scan keeps running.
        </>
      ) : (
        'Getting ready. You can leave this page; the scan keeps running.'
      );
    actions = (
      <Button variant="outline" onClick={() => setConfirmCancel(true)} disabled={!scan.jobId}>
        Cancel scan
      </Button>
    );
  } else if (status === 'completed') {
    title = 'Scan complete';
    description = (
      <>
        Finished at <span className="font-mono tabular-nums">{fmtTime(job?.finishedAt)}</span>.{' '}
        {summary
          ? summary.found > 0
            ? `${plural(summary.found, 'new finding')} to look at. Nothing changes until you decide.`
            : 'Nothing new turned up.'
          : ''}
      </>
    );
    actions = (
      <>
        <Button variant="outline" onClick={scan.reset}>
          Done
        </Button>
        <Link
          href={summary && summary.found > 0 ? '/app/findings?ownership=unreviewed' : '/app/findings'}
          className={buttonClasses('primary')}
        >
          Review findings
        </Link>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title={title} description={description} actions={actions} />

      {scan.resolving ? (
        <div role="status" aria-busy="true" className="space-y-3">
          <span className="sr-only">Checking for a scan in progress…</span>
          <Skeleton className="h-2 w-full rounded-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : running ? (
        <ScanRunning
          job={job}
          progress={progress}
          queued={status === 'queued' || status === 'starting'}
          stalled={scan.stalled}
          error={scan.error?.message ?? null}
          onResume={scan.resume}
        />
      ) : status === 'completed' ? (
        <>
          <ScanSummaryView job={job} summary={summary} />
          <ScanHistory refreshKey={scan.jobId ?? 'done'} limit={5} />
        </>
      ) : (
        <>
          {status === 'cancelled' && (
            <Alert tone="info" title="Scan cancelled">
              Findings saved before you cancelled are kept. Start a new scan whenever you like.
            </Alert>
          )}
          {scan.error && (
            <Alert
              tone={scan.error.code === 'scan_quota_exceeded' ? 'warning' : 'error'}
              title={
                scan.error.code === 'scan_quota_exceeded'
                  ? 'Scan limit reached'
                  : scan.error.code === 'scan_failed'
                    ? 'The scan stopped early'
                    : 'The scan did not start'
              }
              action={
                scan.error.code !== 'scan_quota_exceeded' && ready ? (
                  <Button variant="outline" size="sm" onClick={() => void scan.start()}>
                    Try again
                  </Button>
                ) : undefined
              }
            >
              {scan.error.message}
            </Alert>
          )}
          <PrereqList items={prereqs} />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <ScanScope setup={setup} />
            <ScanHistory refreshKey={status} />
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        onConfirm={doCancel}
        title="Cancel this scan?"
        item={
          total > 0 ? (
            <>
              The scan started at <span className="font-mono">{fmtTime(job?.startedAt)}</span>,{' '}
              <span className="font-mono">{checked}</span> of <span className="font-mono">{total}</span> sources checked
            </>
          ) : (
            'The scan that is starting now'
          )
        }
        consequence="We stop checking the remaining sources. Findings already saved stay in your list."
        reversibility={{ reversible: false, text: 'A cancelled scan cannot be resumed, but you can start a new one.' }}
        next="You go back to the scan page. A new scan checks every source again and counts toward your daily scan limit."
        confirmLabel="Cancel scan"
        cancelLabel="Keep scanning"
      />
    </div>
  );
}
