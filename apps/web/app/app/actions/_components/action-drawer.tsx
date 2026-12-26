'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  api,
  ApiError,
  type ActionFindingContext,
  type ActionWithStatus,
  type MonitoringRule,
  type RemovalAuthorization,
  type RemovalThread,
  type VerificationOutcome,
} from '../../../../lib/api';
import { Drawer } from '../../../../components/ui/drawer';
import { Button } from '../../../../components/ui/button';
import { Alert } from '../../../../components/ui/alert';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { Skeleton } from '../../../../components/ui/skeleton';
import { useToast } from '../../../../components/ui/toast';
import { SoonBadge } from '../../../../components/coming-soon';
import { AGENT_SOON_LINE } from './authorization-panel';
import { safeHref } from '../../../../lib/utils';
import { BrokerContactBlock } from '../../../../components/broker-contact';
import { ActionStatus, statusMeta } from './action-status';
import { DeadlineClock } from './action-row';
import { EvidenceSection, RequestTemplate, Section, StepChecklist, TrailTimeline } from './sections';
import { buildTrail, exportEvidence } from './trail';
import {
  PUBLIC_RECORD_LABEL,
  actionTypeLabel,
  displayStatusOf,
  fmtUtc,
  isPublicRecordNotApplicable,
  isRemovalType,
  needsApproval,
  sharedDetails,
  joinAnd,
  VERIFICATION_LABEL,
  labelFor,
} from './model';

const SENT_STATES = new Set(['submitting', 'submitted', 'awaiting_response', 'responded', 'rejected']);
const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
/** The server's safe-by-default gate for agent sending (removal.service.ts). */
export const isAgentOffError = (e: unknown) =>
  e instanceof ApiError && (e.code === 'feature_unavailable' || /turned off/i.test(e.message));

export function ActionDrawer({
  action,
  open,
  onClose,
  auth,
  monitoring,
  agentUnavailable,
  onAgentUnavailable,
  onUpdated,
  onReload,
  onSetUpAuthorization,
}: {
  action: ActionWithStatus | null;
  open: boolean;
  onClose: () => void;
  auth: RemovalAuthorization | null;
  monitoring: MonitoringRule | null;
  agentUnavailable: boolean;
  onAgentUnavailable: () => void;
  onUpdated: (a: ActionWithStatus) => void;
  onReload: () => Promise<void>;
  onSetUpAuthorization: () => void;
}) {
  const { toast } = useToast();
  const [thread, setThread] = React.useState<RemovalThread | null>(null);
  const [ctx, setCtx] = React.useState<ActionFindingContext | null>(null);
  const [ctxLoading, setCtxLoading] = React.useState(false);
  const [ctxError, setCtxError] = React.useState<string | null>(null);
  const [recheck, setRecheck] = React.useState<VerificationOutcome | null>(null);
  const [recheckBusy, setRecheckBusy] = React.useState(false);
  const [recheckError, setRecheckError] = React.useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = React.useState(false);
  const [confirmSend, setConfirmSend] = React.useState(false);

  const actionId = action?.id ?? null;
  const findingId = action?.finding.id ?? null;

  const loadContext = React.useCallback(async () => {
    if (!actionId || !findingId) return;
    setCtxLoading(true);
    setCtxError(null);
    const [t, f] = await Promise.allSettled([
      api.get<RemovalThread>(`/removal/thread?actionId=${encodeURIComponent(actionId)}`),
      api.get<ActionFindingContext>(`/findings/${encodeURIComponent(findingId)}`),
    ]);
    if (t.status === 'fulfilled') setThread(t.value);
    if (f.status === 'fulfilled') setCtx(f.value);
    const failed = [t, f].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
    if (failed) setCtxError(errMsg(failed.reason, 'Part of the evidence trail could not be loaded.'));
    setCtxLoading(false);
  }, [actionId, findingId]);

  React.useEffect(() => {
    setThread(null);
    setCtx(null);
    setRecheck(null);
    setRecheckError(null);
    if (open && actionId) void loadContext();
  }, [open, actionId, loadContext]);

  const trail = React.useMemo(
    () => (action ? buildTrail(action, thread, ctx, monitoring) : []),
    [action, thread, ctx, monitoring],
  );

  if (!action) return null;

  const status = displayStatusOf(action);
  const title = action.finding.title ?? action.finding.sourceUrl;
  const broker = ctx?.source?.name ?? 'the broker';
  const removal = isRemovalType(action.actionType);
  const approvalNeeded = needsApproval(action);
  const sent = SENT_STATES.has(action.actionStatus) || Boolean(action.submittedAt);
  // Only offer sending while there is something to send for: not yet sent, and not already confirmed gone.
  const sendable = !sent && (status === 'not_submitted' || status === 'still_present' || status === 'unverifiable');
  const canAgentSend = action.actionType === 'request_removal' && action.userApproved && sendable;
  const authorized = auth?.authorized ?? false;
  const canRecheck = status !== 'not_applicable';
  const useRetry = action.verification?.status === 'unverifiable';
  const shared = sharedDetails(action.emailTemplate);
  const recheckPublicRecord = recheck?.status === 'not_applicable' && recheck.reason === 'public_record_not_removable';
  const publicRecord =
    status === 'not_applicable' && (isPublicRecordNotApplicable(action) || ctx?.nonRemovablePublicRecord === true || recheckPublicRecord);
  const planTopic = recheck?.guidanceTopic ?? ctx?.guidanceTopic ?? null;
  const planLink = planTopic ? (
    <Link
      href={`/app/protect/${planTopic}`}
      className="font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
    >
      See what you can do
    </Link>
  ) : null;

  async function runRecheck() {
    if (!action) return;
    setRecheckBusy(true);
    setRecheckError(null);
    try {
      const out = await api.post<VerificationOutcome>(useRetry ? '/verification/retry' : '/verification/start', {
        findingId: action.finding.id,
      });
      setRecheck(out);
      toast({
        tone: out.status === 'verified_removed' ? 'success' : 'info',
        title: `Re-check finished: ${out.displayLabel ?? labelFor(VERIFICATION_LABEL, out.status)}`,
      });
      await Promise.all([onReload(), loadContext()]);
    } catch (e) {
      const msg = errMsg(e, 'The re-check did not run. Nothing was recorded.');
      setRecheckError(msg);
      toast({ tone: 'error', title: 'Re-check failed', description: msg });
    } finally {
      setRecheckBusy(false);
    }
  }

  async function approve() {
    if (!action) return;
    try {
      const updated = await api.post<ActionWithStatus>(`/actions/${action.id}/approve`);
      onUpdated(updated);
      toast({ tone: 'success', title: 'Request approved', description: 'Nothing has been sent yet.' });
    } catch (e) {
      throw new Error(errMsg(e, 'Could not approve the request. Nothing was changed.'));
    }
  }

  async function send() {
    if (!action) return;
    try {
      await api.post('/removal/submit', { actionId: action.id });
    } catch (e) {
      if (isAgentOffError(e)) {
        onAgentUnavailable();
        toast({ tone: 'info', title: 'Sending on your behalf is coming soon', description: 'Nothing was sent. Use the request template to send it yourself.' });
        return;
      }
      throw new Error(errMsg(e, 'The request was not sent. Try again.'));
    }
    toast({ tone: 'success', title: `Removal request sent to ${broker}`, description: 'The 45-day response clock has started.' });
    await Promise.all([onReload(), loadContext()]);
  }

  // ── Footer: one primary action, chosen by what this request needs next ──
  let primary: React.ReactNode = null;
  if (approvalNeeded) {
    primary = <Button onClick={() => setConfirmApprove(true)}>Approve request</Button>;
  } else if (canAgentSend && authorized && !agentUnavailable) {
    primary = <Button onClick={() => setConfirmSend(true)}>Send on my behalf</Button>;
  }
  const recheckButton = canRecheck ? (
    <Button variant={primary ? 'outline' : 'primary'} loading={recheckBusy} onClick={runRecheck}>
      {useRetry ? 'Try the check again' : 'Re-check now'}
    </Button>
  ) : null;

  const footer = (
    <>
      {primary}
      {recheckButton}
      <Button
        variant="ghost"
        className="sm:ml-auto"
        onClick={() => {
          exportEvidence(action, trail, ctx);
          toast({ tone: 'success', title: 'Evidence exported', description: 'A JSON file with the timeline and hashes was downloaded.' });
        }}
      >
        Export evidence
      </Button>
    </>
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      size="lg"
      title={title}
      description={
        <>
          {ctx?.source?.name ? `${ctx.source.name} · ` : ''}
          {actionTypeLabel(action)}
        </>
      }
      footer={footer}
    >
      <div className="space-y-6">
        {/* Where it stands */}
        <section aria-label="Current status" className="space-y-3 rounded-lg bg-surface-1 p-3.5">
          {approvalNeeded ? (
            <p className="text-13 font-medium text-primary">Needs your approval</p>
          ) : (
            <ActionStatus status={status} label={publicRecord ? PUBLIC_RECORD_LABEL : undefined} />
          )}
          <p className="text-13 text-foreground">{action.displayDetail ?? statusMeta(status).explanation}</p>
          {publicRecord && planLink && <p className="text-13">{planLink}</p>}
          {status === 'awaiting_response' && <DeadlineClock action={action} />}
          {sent && (status === 'reappeared' || status === 'still_present' || status === 'broker_declined') && (
            <p className="text-13 text-muted-foreground">
              To ask again, open the finding and choose Request removal.{' '}
              <Link href="/app/findings" className="font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
                Go to findings
              </Link>
            </p>
          )}
          <a
            href={safeHref(action.finding.sourceUrl)}
            target="_blank"
            rel="noreferrer noopener"
            className="block truncate text-xs text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground"
          >
            {action.finding.sourceUrl}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </section>

        {/* In-place re-check outcome */}
        {(recheck || recheckError) && (
          <div aria-live="polite">
            {recheckError ? (
              <Alert tone="error" title="Re-check did not run" action={<Button size="sm" variant="outline" onClick={runRecheck}>Try again</Button>}>
                {recheckError}
              </Alert>
            ) : recheck ? (
              <div className="rounded-lg border border-border p-3.5">
                <p className="text-xs text-subtle-foreground">
                  Re-check just now · <span className="font-mono tabular-nums">{fmtUtc(recheck.checkedAt)}</span>
                </p>
                <div className="mt-1.5">
                  <ActionStatus
                    status={recheck.status === 'verified_removed' ? 'verified_gone' : recheck.status === 'not_applicable' ? 'not_applicable' : recheck.status}
                    label={recheckPublicRecord ? PUBLIC_RECORD_LABEL : undefined}
                  />
                </div>
                <p className="mt-1 text-13 text-foreground">{recheck.displayDetail}</p>
                {recheckPublicRecord && planLink && <p className="mt-1 text-13">{planLink}</p>}
                <p className="mt-1 font-mono text-2xs tabular-nums text-subtle-foreground">
                  {recheck.httpStatus ? `HTTP ${recheck.httpStatus}` : 'No HTTP response'}
                  {recheck.identifyingTextPresent != null && ` · your details ${recheck.identifyingTextPresent ? 'found' : 'not found'} on the page`}
                  {recheck.simulated && ' · simulated (demo environment)'}
                </p>
              </div>
            ) : null}
          </div>
        )}

        {/* What the request shares + sending */}
        {removal && (sendable || approvalNeeded || sent) && (
          <Section title={sent ? 'What the request shared' : 'What this request shares'}>
            <div className="space-y-2 rounded-md border border-border p-3 text-13 text-muted-foreground">
              {shared.length > 0 ? (
                <p>
                  {sent ? 'The request gave' : 'The prepared request gives'} {broker}{' '}
                  <span className="text-foreground">{joinAnd(shared)}</span>. Nothing else from your profile.
                </p>
              ) : (
                <p>The request {sent ? 'named' : 'names'} you and the listing it refers to. Nothing else from your profile.</p>
              )}
              {canAgentSend && authorized && !agentUnavailable && (
                <p>
                  If TwinID sends it, the email is signed as your authorized agent (
                  <span className="text-foreground">{auth?.authorizedName}</span>) and shares your name and the listing
                  {auth?.ccClient ? '. Because you are CC’d, the broker also sees your email address' : ''}.
                </p>
              )}
              <p className="text-xs text-subtle-foreground">We cannot promise the broker complies. We check the page ourselves and show you the result.</p>
            </div>
            {canAgentSend && agentUnavailable && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border px-3 py-2 text-13 text-muted-foreground">
                <span className="font-medium text-foreground">Send on my behalf</span>
                <SoonBadge />
                <span className="basis-full">{AGENT_SOON_LINE} Copy the request below, send it, then tick the steps.</span>
              </div>
            )}
            {canAgentSend && !authorized && !agentUnavailable && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                <p className="text-13 text-muted-foreground">Want TwinID to send it? Authorize us as your agent first.</p>
                <Button size="sm" variant="outline" onClick={onSetUpAuthorization}>
                  Set up sending
                </Button>
              </div>
            )}
          </Section>
        )}

        {removal && action.contact && (sendable || approvalNeeded) && (
          <Section title="Who to contact">
            <BrokerContactBlock contact={action.contact} />
          </Section>
        )}

        <Section title="Evidence trail" aside={<span className="font-mono text-2xs text-subtle-foreground">UTC</span>}>
          {ctxError && (
            <Alert tone="error" action={<Button size="sm" variant="outline" onClick={() => void loadContext()}>Retry</Button>}>
              {ctxError} Showing what we have.
            </Alert>
          )}
          {ctxLoading && !ctx && !thread ? (
            <div className="space-y-3" aria-hidden>
              <Skeleton className="h-3 w-40" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-40" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : (
            <TrailTimeline events={trail} />
          )}
        </Section>

        {action.steps.length > 0 && (
          <Section
            title="Steps"
            aside={
              <span className="font-mono text-2xs tabular-nums text-subtle-foreground">
                {action.steps.filter((s) => s.status === 'done').length}/{action.steps.length}
              </span>
            }
          >
            <StepChecklist action={action} onUpdated={onUpdated} />
          </Section>
        )}

        {action.emailTemplate && (sendable || approvalNeeded) && (
          <Section title="Request to send">
            <RequestTemplate text={action.emailTemplate} to={action.emailTo} subject={action.emailSubject} />
          </Section>
        )}

        <Section title="Evidence" aside={<span className="font-mono text-2xs tabular-nums text-subtle-foreground">{action.evidence.length}</span>}>
          <EvidenceSection action={action} onUpdated={onUpdated} onReload={onReload} />
        </Section>
      </div>

      <ConfirmDialog
        open={confirmApprove}
        onClose={() => setConfirmApprove(false)}
        onConfirm={approve}
        title="Approve this removal request?"
        item={<>{title}{ctx?.source?.name ? ` (${ctx.source.name})` : ''}</>}
        consequence={`Marks the request as ready. Nothing is sent to ${broker} yet.`}
        reversibility={{ reversible: false, text: 'Approval cannot be withdrawn, but it sends nothing by itself. You decide when, and whether, to send.' }}
        next={
          authorized && !agentUnavailable
            ? 'Send it yourself with the template, or choose Send on my behalf. The 45-day clock starts when it is sent.'
            : 'Send it yourself with the template and tick the steps. The 45-day clock starts when it is sent.'
        }
        confirmLabel="Approve request"
      />
      <ConfirmDialog
        open={confirmSend}
        onClose={() => setConfirmSend(false)}
        onConfirm={send}
        title={`Send this removal request to ${broker}?`}
        item={<>{title}<span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{action.finding.sourceUrl}</span></>}
        consequence={
          <>
            TwinID emails the request to {broker} as authorized agent for {auth?.authorizedName}. It shares your name and the
            listing{auth?.ccClient ? ', and your email address because you are CC’d' : ''}.
          </>
        }
        reversibility={{ reversible: false, text: 'An email cannot be unsent. The request removes nothing by itself; the broker decides.' }}
        next="Brokers have 45 days to respond. Replies appear in the evidence trail, and we re-check the page ourselves before calling anything gone."
        confirmLabel="Send request"
      />
    </Drawer>
  );
}
