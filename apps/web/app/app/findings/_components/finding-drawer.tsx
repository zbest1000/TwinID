'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  ConfidenceMeter,
  ConfirmDialog,
  Drawer,
  Skeleton,
  SeverityBadge,
  StatusPill,
  Timeline,
  TimelineItem,
  buttonClasses,
  useToast,
} from '../../../../components/ui';
import {
  ApiError,
  findingsApi,
  removalNotSupportedDetails,
  type ActionDisplayState,
  type FindingDetail,
  type FindingListItem,
  type FindingUserStatus,
  type OwnershipStatus,
} from '../../../../lib/api';
import { REMOVAL_STATUS, describe } from '../../../../lib/removal-status';
import { severityForFinding } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import { BrokerContactBlock } from '../../../../components/broker-contact';
import {
  age,
  formatDate,
  formatDateTime,
  hostOf,
  httpUrl,
  indicatorLabel,
  isBreachLike,
  isPublicRecordType,
  signalLabel,
  sourceLine,
  stripRiskPrefix,
} from './format';

type SettableOwnership = Exclude<OwnershipStatus, 'unreviewed'>;

/** A removal the API refused because the source does not remove this kind of public record. */
type RemovalBlocked = { message: string; href: string; sourceName: string };

/** Where the plan for this finding lives; only our own /app/protect routes. */
function planHref(d: FindingDetail): string {
  return d.guidanceTopic ? `/app/protect/${d.guidanceTopic}` : '/app/protect';
}

const isGovernmentId = (d: FindingDetail) => d.guidanceTopic === 'government-id';

/**
 * Finding detail, in the order a person decides: what we found → why we think it
 * is you → what it enables → is it you? → what we did about it. The type-specific
 * next step sits in the sticky footer.
 */
export function FindingDrawer({
  findingId,
  preview,
  version,
  onClose,
  onSetOwnership,
  onChanged,
  position,
}: {
  findingId: string | null;
  /** The list row, shown while the detail loads. */
  preview?: FindingListItem;
  /** Bumped by the page after it changes this finding, to refetch. */
  version: number;
  onClose: () => void;
  onSetOwnership: (id: string, next: SettableOwnership, prev: OwnershipStatus) => Promise<void>;
  /** Something about this finding changed here (status, removal): refresh the list. */
  onChanged: () => void;
  /** "3 of 50" for the J/K hint. */
  position: { index: number; count: number } | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [detail, setDetail] = React.useState<FindingDetail | null>(null);
  const [actionState, setActionState] = React.useState<ActionDisplayState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [reloadTick, setReloadTick] = React.useState(0);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmRemoval, setConfirmRemoval] = React.useState(false);
  const [guideOpen, setGuideOpen] = React.useState(false);
  const [removalBlocked, setRemovalBlocked] = React.useState<RemovalBlocked | null>(null);
  const guideRef = React.useRef<HTMLDivElement>(null);
  const lastId = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!findingId) {
      lastId.current = null;
      return;
    }
    let cancelled = false;
    const sameFinding = lastId.current === findingId;
    lastId.current = findingId;
    if (!sameFinding) {
      // A different finding: never show the previous one's evidence.
      setDetail(null);
      setActionState(null);
      setGuideOpen(false);
      setRemovalBlocked(null);
    }
    setLoading(true);
    setError(null);
    findingsApi
      .detail(findingId)
      .then(async (d) => {
        if (cancelled) return;
        setDetail(d);
        const ref = d.openAction ?? d.latestAction;
        if (ref && ref.actionType === 'request_removal') {
          try {
            const a = await findingsApi.action(ref.id);
            if (!cancelled) setActionState(a);
          } catch {
            if (!cancelled) setActionState(null);
          }
        } else {
          setActionState(null);
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setError(
          e instanceof ApiError && e.code === 'not_found'
            ? 'We could not find this finding. It may have been removed from your list.'
            : e instanceof ApiError
              ? e.message
              : 'Could not load this finding.',
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [findingId, version, reloadTick]);

  const open = findingId !== null;
  const d = detail && detail.id === findingId ? detail : null;
  const p = preview && preview.id === findingId ? preview : undefined;
  const title = d?.title ?? p?.title ?? (error ? 'Finding' : 'Loading finding…');
  const sourceName = d?.source?.name ?? p?.sourceName ?? null;
  const sourceType = d?.sourceType ?? p?.sourceType ?? null;
  const discoveredAt = d?.discoveredAt ?? p?.discoveredAt;

  async function changeOwnership(next: SettableOwnership) {
    if (!d || busy) return;
    setBusy(`own:${next}`);
    try {
      await onSetOwnership(d.id, next, d.ownershipStatus);
    } finally {
      setBusy(null);
    }
  }

  async function changeStatus(next: FindingUserStatus, prev: string) {
    if (!d || busy) return;
    const id = d.id;
    setBusy(`status:${next}`);
    try {
      await findingsApi.setStatus(id, next);
      onChanged();
      setReloadTick((t) => t + 1);
      const undo = async () => {
        try {
          await findingsApi.setStatus(id, (['new', 'monitoring', 'ignored', 'escalated'].includes(prev) ? prev : 'new') as FindingUserStatus);
          onChanged();
          setReloadTick((t) => t + 1);
          toast({ title: 'Change undone', tone: 'info' });
        } catch (e) {
          toast({ title: 'Could not undo', description: e instanceof Error ? e.message : undefined, tone: 'error' });
        }
      };
      if (next === 'monitoring') {
        toast({
          title: 'Added to monitoring',
          description: 'We re-check it with each scan and tell you if it changes.',
          tone: 'success',
        });
      } else if (next === 'ignored') {
        toast({
          title: 'Ignored',
          description: 'It stays in your list but no longer asks for attention.',
          tone: 'success',
          action: { label: 'Undo', onClick: () => void undo() },
        });
      } else {
        toast({ title: prev === 'monitoring' ? 'Stopped monitoring' : 'Restored', tone: 'success' });
      }
    } catch (e) {
      toast({
        title: 'That did not go through',
        description: e instanceof Error ? e.message : 'Nothing was changed. Try again.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function requestRemoval() {
    if (!d) return;
    // Throwing keeps the ConfirmDialog open with the message.
    try {
      await findingsApi.requestRemoval(d.id);
    } catch (e) {
      const blocked = removalNotSupportedDetails(e);
      if (!blocked) throw e;
      // Not an error the user caused: close the dialog and explain calmly in the drawer.
      setRemovalBlocked({
        message: e instanceof ApiError ? e.message : '',
        href: blocked.guidanceHref,
        sourceName: blocked.sourceName || d.source?.name || 'This site',
      });
      return;
    }
    onChanged();
    setReloadTick((t) => t + 1);
    toast({
      title: `Removal request prepared for ${d.source?.name ?? 'this site'}`,
      description: 'Review and approve it on Actions. Nothing is sent until you do.',
      tone: 'success',
      duration: 8000,
      action: { label: 'Open Actions', onClick: () => router.push('/app/actions') },
    });
  }

  function toggleGuide() {
    setGuideOpen((v) => {
      const next = !v;
      if (next) {
        requestAnimationFrame(() => {
          guideRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          guideRef.current?.focus({ preventScroll: true });
        });
      }
      return next;
    });
  }

  const description = (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <span>{sourceLine(sourceType, sourceName)}</span>
      {discoveredAt && (
        <>
          <span aria-hidden>·</span>
          <span>
            found <time dateTime={discoveredAt}>{age(discoveredAt)} ago</time>
          </span>
        </>
      )}
    </span>
  );

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        size="lg"
        title={<span className="block text-pretty">{title}</span>}
        description={description}
        footer={d ? <Footer d={d} busy={busy} guideOpen={guideOpen} onToggleGuide={toggleGuide} onRequestRemoval={() => setConfirmRemoval(true)} onStatus={changeStatus} position={position} /> : position ? <KeyHint position={position} /> : undefined}
      >
        {error && !d ? (
          <Alert
            tone="error"
            title="Could not load this finding"
            action={
              <Button size="sm" variant="outline" onClick={() => setReloadTick((t) => t + 1)}>
                Try again
              </Button>
            }
          >
            {error}
          </Alert>
        ) : !d ? (
          <DetailSkeleton />
        ) : (
          <DetailBody
            d={d}
            actionState={actionState}
            busy={busy}
            refreshing={loading}
            onOwnership={changeOwnership}
            guideOpen={guideOpen}
            guideRef={guideRef}
            removalBlocked={removalBlocked}
          />
        )}
      </Drawer>
      {d && (
        <RemovalConfirm
          open={confirmRemoval}
          onClose={() => setConfirmRemoval(false)}
          onConfirm={requestRemoval}
          d={d}
        />
      )}
    </>
  );
}

// ── Body ────────────────────────────────────────────────────────────────────────

function Section({
  title,
  children,
  className,
  id,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0', className)}>
      <h3 id={id} className="mb-2 text-2xs font-medium uppercase tracking-[0.06em] text-subtle-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function DetailBody({
  d,
  actionState,
  busy,
  refreshing,
  onOwnership,
  guideOpen,
  guideRef,
  removalBlocked,
}: {
  d: FindingDetail;
  actionState: ActionDisplayState | null;
  busy: string | null;
  refreshing: boolean;
  onOwnership: (o: SettableOwnership) => void;
  guideOpen: boolean;
  guideRef: React.RefObject<HTMLDivElement | null>;
  removalBlocked: RemovalBlocked | null;
}) {
  const ids = React.useId();
  const level = severityForFinding(d);
  const link = httpUrl(d.sourceUrl);
  const host = hostOf(d.sourceUrl);
  const reappeared = d.findingStatus === 'reappeared';
  const enables = stripRiskPrefix(d.risk?.explanation);
  const breach = isBreachLike(d.sourceType);
  const mismatched = d.mismatchedSignals ?? [];

  return (
    <div className="space-y-6" aria-busy={refreshing || undefined}>
      {reappeared && (
        <Alert tone="warning" title="This came back">
          It was gone at an earlier check and is visible again. We keep the full history below. You can request
          removal again; brokers often relist people when they refresh their data.
        </Alert>
      )}
      {d.removalVerified && !reappeared && (
        <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-3">
          <StatusPill status="verified_gone" explain />
        </div>
      )}

      {isGovernmentId(d) && <GovernmentIdBlock />}
      {removalBlocked && (
        <Alert
          tone="info"
          title={`${removalBlocked.sourceName} does not remove this kind of record`}
          action={
            <Link href={removalBlocked.href} className={buttonClasses('outline', 'sm')}>
              See what you can do
            </Link>
          }
        >
          {removalBlocked.message || 'This is a public record, so TwinID will not prepare a removal request for it.'}
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge level={level} suffix={level === 'resolved' ? undefined : 'risk'} variant="soft" />
        {d.ownershipStatus !== 'unreviewed' && (
          <Badge tone="neutral" glyph={false} className="border border-border bg-transparent">
            {d.ownershipStatus === 'mine' ? 'You said this is you' : d.ownershipStatus === 'not_mine' ? 'You said this is not you' : 'You are not sure'}
          </Badge>
        )}
      </div>

      {d.nonRemovablePublicRecord && !removalBlocked && <PublicRecordBlock d={d} />}

      <Section title="What we found" id={`${ids}-found`}>
        {d.maskedSnippet ? (
          <p className="whitespace-pre-wrap rounded-md border border-border bg-surface-1 px-3 py-2.5 font-mono text-xs leading-[19px] text-muted-foreground [overflow-wrap:anywhere]">
            {d.maskedSnippet}
          </p>
        ) : (
          <p className="text-13 text-muted-foreground">We saved no text from this page, only its address.</p>
        )}
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-13 text-muted-foreground">
          <span>{d.source?.name ?? sourceLine(d.sourceType, null)}</span>
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="hit-44 inline-flex min-w-0 items-center gap-1 text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
            >
              <span className="truncate">Open the page{host ? ` (${host})` : ''}</span>
              <ExternalGlyph />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : (
            <span className="text-subtle-foreground">No safe link to show</span>
          )}
        </p>
        <p className="mt-1 text-xs text-subtle-foreground">
          Personal details are partly hidden here. The original page may show more.
        </p>
      </Section>

      <Section title="Why we think it is you" id={`${ids}-why`}>
        <ConfidenceMeter score={d.confidenceScore} />
        {d.nameOnlyMatch && (
          <p className="mt-3 flex items-start gap-2 rounded-md border border-border bg-surface-1 px-3 py-2 text-13 text-foreground">
            <InfoGlyph />
            <span>
              Only your name matches — common names often produce false matches. Check the details before you
              act.
            </span>
          </p>
        )}
        <ul className="mt-3 grid gap-1.5 text-13">
          {d.matchedSignals.map((s, i) => (
            <SignalRow key={`m${i}`} kind="match" label={signalLabel(s.type, s.label)} value={s.value} />
          ))}
          {mismatched.map((s, i) => (
            <SignalRow
              key={`x${i}`}
              kind="differs"
              label={signalLabel(s.type, s.label)}
              value={s.detail ?? (s.value ? `Shows ${s.value}` : 'Different from your profile')}
            />
          ))}
          {d.unmatchedSignals.map((s, i) => (
            <SignalRow key={`u${i}`} kind="absent" label={signalLabel(s.type, s.label)} value="Not shown on this page" />
          ))}
        </ul>
        {d.unmatchedSignals.length > 0 && (
          <p className="mt-2 text-xs text-subtle-foreground">
            “Not shown” means the page does not mention that detail. It does not mean the page contradicts you.
          </p>
        )}
      </Section>

      <Section title="What it enables" id={`${ids}-enables`}>
        <p className="text-13 text-muted-foreground">
          {enables || 'We found no details here that are risky on their own.'}
        </p>
        {d.risk?.indicators?.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Details this page exposes">
            {d.risk.indicators.map((k) => (
              <li key={k}>
                <Badge tone="neutral" glyph={false} className="border border-border bg-transparent">
                  {indicatorLabel(k)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {breach && guideOpen && (
        <div
          ref={guideRef}
          tabIndex={-1}
          id={`${ids}-guide`}
          className="rounded-lg border border-border bg-surface-1 px-4 py-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <h3 className="text-sm font-medium text-foreground">What to do about a breach</h3>
          <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-13 text-muted-foreground marker:font-mono marker:text-subtle-foreground">
            <li>
              Change your password on {d.source?.name === 'Have I Been Pwned' ? 'the breached site' : 'that site'}, and
              on every other site where you used the same password.
            </li>
            <li>Turn on two-step sign-in (an app code or security key) wherever it is offered.</li>
            <li>Be wary of emails that mention this service. Breached addresses attract phishing.</li>
          </ol>
          <p className="mt-3 text-xs text-subtle-foreground">
            Breach data is copied and traded, so removal is not possible. We keep watching and tell you if your
            details show up somewhere new.{' '}
            <Link href="/app/password" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
              Check whether a password has leaked
            </Link>
          </p>
        </div>
      )}

      {d.source?.contact && (
        <Section title="Who to contact" id={`${ids}-contact`}>
          <BrokerContactBlock contact={d.source.contact} />
        </Section>
      )}

      <Section title="Is this you?" id={`${ids}-own`}>
        <div role="group" aria-labelledby={`${ids}-own`} className="flex flex-wrap gap-2">
          {(
            [
              ['mine', 'This is me'],
              ['not_mine', 'Not me'],
              ['unsure', 'Not sure'],
            ] as Array<[SettableOwnership, string]>
          ).map(([value, label]) => {
            const pressed = d.ownershipStatus === value;
            return (
              <Button
                key={value}
                size="md"
                variant={pressed ? 'secondary' : 'outline'}
                aria-pressed={pressed}
                loading={busy === `own:${value}`}
                disabled={busy !== null && busy !== `own:${value}`}
                onClick={() => !pressed && onOwnership(value)}
                className={cn(pressed && 'ring-1 ring-inset ring-control')}
              >
                {pressed && <CheckGlyph />}
                {label}
              </Button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-subtle-foreground">
          “Not me” takes it out of your score. When you mark 3 or more results that share the same email or
          username as not you, we hide similar matches from future scans.
        </p>
      </Section>

      <Progress d={d} actionState={actionState} />
    </div>
  );
}

function SignalRow({ kind, label, value }: { kind: 'match' | 'differs' | 'absent'; label: string; value: string }) {
  const word = kind === 'match' ? 'Matches' : kind === 'differs' ? 'Differs' : 'Not shown';
  return (
    <li className="grid grid-cols-[16px_88px_minmax(0,1fr)] items-baseline gap-2">
      <span aria-hidden className={cn('text-center', kind === 'match' ? 'text-resolved' : kind === 'differs' ? 'text-high' : 'text-subtle-foreground')}>
        {kind === 'match' ? '✓' : kind === 'differs' ? '✕' : '–'}
      </span>
      <span className={kind === 'absent' ? 'text-muted-foreground' : 'text-foreground'}>
        <span className="sr-only">{word}: </span>
        {label}
      </span>
      <span className={cn('[overflow-wrap:anywhere]', kind === 'absent' ? 'text-subtle-foreground' : 'text-muted-foreground', kind === 'match' && 'font-mono text-xs leading-5')}>
        {value}
      </span>
    </li>
  );
}

const ACTION_NAME: Record<string, string> = {
  request_removal: 'Removal request',
  monitor: 'Monitoring',
  keep: 'Kept as is',
  make_private: 'Make private',
};

const ACTION_STATUS_WORD: Record<string, string> = {
  drafted: 'Drafted — waiting for your approval',
  in_progress: 'In progress',
  completed: 'Done',
  failed: 'Did not go through',
  cancelled: 'Cancelled',
};

function verificationText(v: FindingDetail['verifications'][number]): string {
  const parts: string[] = [];
  if (v.httpStatus === null) parts.push('The page could not be loaded.');
  else parts.push(`The page answered ${v.httpStatus}.`);
  if (v.identifyingTextPresent === true) parts.push('Your details were on it.');
  if (v.identifyingTextPresent === false) parts.push('Your details were not on it.');
  if (v.searchSnippetPresent === true) parts.push('Search results still show a snippet.');
  return parts.join(' ');
}

function Progress({ d, actionState }: { d: FindingDetail; actionState: ActionDisplayState | null }) {
  const action = d.openAction ?? d.latestAction;
  const verifications = [...d.verifications].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
  if (!action && verifications.length === 0) return null;
  // A finding that came back outranks an older "verified gone" on its request.
  const reappeared = d.findingStatus === 'reappeared';
  const known = reappeared || (actionState && actionState.displayStatus in REMOVAL_STATUS);
  const shownStatus = reappeared ? 'reappeared' : actionState?.displayStatus ?? '';
  return (
    <Section title="What we have done" id="finding-progress">
      {action && (
        <div className="rounded-lg border border-border bg-surface-1 px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-13 font-medium text-foreground">{ACTION_NAME[action.actionType] ?? action.actionType}</p>
            {known ? (
              <StatusPill status={shownStatus} />
            ) : (
              <span className="text-xs text-muted-foreground">
                {ACTION_STATUS_WORD[action.actionStatus] ?? action.actionStatus.replace(/_/g, ' ')}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {reappeared
              ? 'It was verified gone earlier, and a later check found it again.'
              : known
              ? actionState!.displayDetail ?? describe(shownStatus).explanation
              : action.actionStatus === 'drafted'
                ? 'Nothing has been sent yet. Review and approve the request on Actions.'
                : `Started ${formatDate(action.createdAt)}.`}
            {actionState?.deadlineAt && (
              <>
                {' '}
                Response due by <span className="font-mono">{formatDate(actionState.deadlineAt)}</span>
                {actionState.overdue ? ' (overdue)' : ''}.
              </>
            )}
          </p>
          <Link
            href="/app/actions"
            className="hit-44 mt-2 inline-block text-13 font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
          >
            View on Actions
          </Link>
        </div>
      )}
      {verifications.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-13 font-medium text-foreground">Re-check history</p>
          <Timeline>
            {verifications.map((v, i) => {
              const meta = describe(v.status);
              return (
                <TimelineItem
                  key={v.id}
                  time={formatDateTime(v.checkedAt)}
                  dateTime={v.checkedAt}
                  state={i === 0 ? 'current' : 'done'}
                  title={meta.label}
                >
                  {verificationText(v)}
                </TimelineItem>
              );
            })}
          </Timeline>
        </div>
      )}
    </Section>
  );
}

// ── Footer (type-specific next step) ──────────────────────────────────────────

function Footer({
  d,
  busy,
  guideOpen,
  onToggleGuide,
  onRequestRemoval,
  onStatus,
  position,
}: {
  d: FindingDetail;
  busy: string | null;
  guideOpen: boolean;
  onToggleGuide: () => void;
  onRequestRemoval: () => void;
  onStatus: (next: FindingUserStatus, prev: string) => void;
  position: { index: number; count: number } | null;
}) {
  const s = d.findingStatus;
  const monitoring = s === 'monitoring';
  const removalOpen = d.openAction?.actionType === 'request_removal';
  const breach = isBreachLike(d.sourceType);
  // Brokers, and the copies of a public record that a site will remove. Never the record itself.
  const canRemove =
    (d.sourceType === 'broker' || isPublicRecordType(d.sourceType)) &&
    d.source?.removalSupported === true &&
    !d.nonRemovablePublicRecord;
  const disabled = busy !== null;

  const monitorBtn = (variant: 'primary' | 'outline') =>
    monitoring ? (
      <Button variant="ghost" loading={busy === 'status:new'} disabled={disabled} onClick={() => onStatus('new', s)}>
        Stop monitoring
      </Button>
    ) : (
      <Button variant={variant} loading={busy === 'status:monitoring'} disabled={disabled} onClick={() => onStatus('monitoring', s)}>
        Monitor
      </Button>
    );

  let actions: React.ReactNode = null;
  let note: React.ReactNode = null;

  if (d.ownershipStatus === 'not_mine') {
    note = 'Marked as not you. It no longer counts toward your score.';
  } else if (removalOpen && s === 'reappeared' && canRemove) {
    actions = (
      <>
        <Button variant="primary" disabled={disabled} onClick={onRequestRemoval}>
          Request removal again
        </Button>
        <Link href="/app/actions" className={buttonClasses('outline', 'md')}>
          View request on Actions
        </Link>
      </>
    );
  } else if (removalOpen) {
    actions = (
      <Link href="/app/actions" className={buttonClasses('outline', 'md')}>
        View request on Actions
      </Link>
    );
  } else if (s === 'removed') {
    note = 'Verified gone. We keep checking in case it comes back.';
  } else if (isGovernmentId(d)) {
    actions = (
      <>
        <Link href="/app/protect/government-id" className={buttonClasses('primary', 'md')}>
          Protect your identity
        </Link>
        <Button variant="outline" aria-expanded={guideOpen} onClick={onToggleGuide}>
          {guideOpen ? 'Hide account steps' : 'See account steps'}
        </Button>
        {monitorBtn('outline')}
      </>
    );
  } else if (d.nonRemovablePublicRecord) {
    actions = (
      <>
        <Link href={planHref(d)} className={buttonClasses('primary', 'md')}>
          See what you can do
        </Link>
        {monitorBtn('outline')}
      </>
    );
  } else if (canRemove) {
    actions = (
      <>
        <Button variant="primary" disabled={disabled} onClick={onRequestRemoval}>
          {s === 'reappeared' ? 'Request removal again' : 'Request removal'}
        </Button>
        {monitorBtn('outline')}
      </>
    );
  } else if (breach) {
    actions = (
      <>
        <Button variant="primary" aria-expanded={guideOpen} onClick={onToggleGuide}>
          {guideOpen ? 'Hide what to do' : 'See what to do'}
        </Button>
        {monitorBtn('outline')}
      </>
    );
  } else if (s === 'ignored') {
    actions = (
      <Button variant="outline" loading={busy === 'status:new'} disabled={disabled} onClick={() => onStatus('new', s)}>
        Restore
      </Button>
    );
    note = 'Ignored. It stays here but does not ask for attention.';
  } else {
    actions = (
      <>
        {monitorBtn('primary')}
        <Button variant="ghost" loading={busy === 'status:ignored'} disabled={disabled} onClick={() => onStatus('ignored', s)}>
          Ignore
        </Button>
      </>
    );
  }

  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      {actions}
      {note && <p className="text-13 text-muted-foreground">{note}</p>}
      {canRemove && (!removalOpen || s === 'reappeared') && s !== 'removed' && d.ownershipStatus !== 'not_mine' && (
        <p className="basis-full text-xs text-subtle-foreground">
          A request shares only what the broker needs to find the listing. We cannot promise they comply; we
          re-check and show you the result.
        </p>
      )}
      {position && <KeyHint position={position} className="ml-auto" />}
    </div>
  );
}

function KeyHint({ position, className }: { position: { index: number; count: number }; className?: string }) {
  return (
    <p className={cn('hidden items-center gap-1.5 font-mono text-2xs text-subtle-foreground sm:flex', className)}>
      <kbd className="rounded border border-border px-1">J</kbd>
      <kbd className="rounded border border-border px-1">K</kbd>
      <span>
        {position.index + 1} of {position.count}
      </span>
    </p>
  );
}

// ── Removal confirmation ────────────────────────────────────────────────────────

function RemovalConfirm({
  open,
  onClose,
  onConfirm,
  d,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  d: FindingDetail;
}) {
  const broker = d.source?.name ?? 'the broker';
  const host = hostOf(d.sourceUrl);
  const detail = d.matchedSignals.find((s) => ['email', 'phone', 'username'].includes(s.type));
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={onConfirm}
      title={`Request removal from ${broker}?`}
      item={
        <>
          {d.title ?? 'This listing'}
          {host && <span className="block font-mono text-xs text-muted-foreground">{host}</span>}
        </>
      }
      consequence={
        <>
          We prepare an opt-out request to {broker} that shares only your name, the listing&rsquo;s address
          {detail ? ` and the matching ${signalLabel(detail.type, detail.label).toLowerCase()} (${detail.value})` : ''} so
          they can find the record. We also save a dated snapshot of the page as evidence.
        </>
      }
      reversibility={{
        reversible: true,
        text: 'Nothing is sent until you approve it on Actions, and you can discard the draft there. Once sent, a request cannot be recalled.',
      }}
      next={
        <>
          We cannot promise {broker} complies. After it is sent we re-check the listing and show you the result
          here and on Actions.
          {d.ownershipStatus !== 'mine' && (
            <span className="mt-1 block text-muted-foreground">
              Only request removal for listings that are you. If it is someone else with your name, choose
              &ldquo;Not me&rdquo; instead.
            </span>
          )}
        </>
      }
      confirmLabel="Request removal"
    />
  );
}

// ── Government ID + public record blocks ──────────────────────────────────────

function GovernmentIdBlock() {
  return (
    <section
      aria-labelledby="gov-id-title"
      className="rounded-lg border border-border bg-surface-1 px-4 py-3.5"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <SeverityBadge level="critical" variant="soft" />
        <h3 id="gov-id-title" className="text-sm font-semibold text-foreground">
          A government ID number was part of this breach
        </h3>
      </div>
      <p className="mt-2 text-13 text-muted-foreground">
        The breach report lists a government ID number, such as a Social Security, passport, driver&rsquo;s licence or
        tax ID number, among the data exposed. It cannot be pulled back from copies already in circulation, but a few
        free steps make it much harder to misuse: a credit freeze, an IRS Identity Protection PIN, and securing your
        Social Security and IRS online accounts.
      </p>
      <p className="mt-2 flex items-start gap-2 text-xs text-subtle-foreground">
        <LockGlyph />
        <span>
          TwinID does not know or store the number itself. It only knows the breach reported that kind of data.
        </span>
      </p>
    </section>
  );
}

function PublicRecordBlock({ d }: { d: FindingDetail }) {
  return (
    <section aria-labelledby="public-record-title" className="rounded-lg border border-border bg-surface-1 px-4 py-3.5">
      <h3 id="public-record-title" className="flex items-start gap-2 text-sm font-medium text-foreground">
        <InfoGlyph />
        This is a public record and generally cannot be removed
      </h3>
      {d.publicRecordDetail && <p className="mt-2 text-13 text-muted-foreground">{d.publicRecordDetail}</p>}
      {d.source?.removalNotes && (
        <p className="mt-2 text-13 text-muted-foreground">
          <span className="text-foreground">About {d.source.name}:</span> {d.source.removalNotes}
        </p>
      )}
      <p className="mt-2 text-xs text-subtle-foreground">
        We still show it so you know what it exposes. The plan lists what you can change and the copies that can be
        removed.
      </p>
    </section>
  );
}

// ── Bits ────────────────────────────────────────────────────────────────────────

function LockGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className="mt-0.5 shrink-0">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" strokeLinecap="round" />
    </svg>
  );
}

function DetailSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-6">
      <span className="sr-only">Loading finding…</span>
      <Skeleton className="h-5 w-24 rounded-full" />
      <div className="space-y-2">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-16 w-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-36" />
        <Skeleton className="h-1.5 w-full rounded-full" />
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-3/4" />
        <Skeleton className="h-3 w-2/3" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-3 w-full" />
      </div>
    </div>
  );
}

function ExternalGlyph() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M9 3h4v4M13 3L7.5 8.5M12 9.5V13H3V4h3.5" />
    </svg>
  );
}

function InfoGlyph() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="mt-0.5 shrink-0 text-muted-foreground">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 7.2v3.6M8 4.9v.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0">
      <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
