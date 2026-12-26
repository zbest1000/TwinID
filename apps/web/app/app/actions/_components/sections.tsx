'use client';

import * as React from 'react';
import { api, apiUrl, ApiError, type ActionWithStatus } from '../../../../lib/api';
import { Button, buttonClasses } from '../../../../components/ui/button';
import { Field } from '../../../../components/ui/field';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { Timeline, TimelineItem } from '../../../../components/ui/timeline';
import { StatusPill } from '../../../../components/ui/status-pill';
import { useToast } from '../../../../components/ui/toast';
import { EvidenceUpload } from '../../../../components/evidence-upload';
import { cn } from '../../../../lib/utils';
import { CopyButton } from './copy-button';
import { EVIDENCE_TYPE_LABEL, fmtUtc, humanize, labelFor, shortHash } from './model';
import { prettyEvidence, type TrailEvent } from './trail';

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function Section({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-2', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-13 font-medium text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A hash shown as `sha256 9f2c…41ab` with a copy control for the full value. */
export function HashChip({ hash, what }: { hash: string; what: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-2xs tabular-nums text-subtle-foreground" title={hash}>
        sha256 {shortHash(hash)}
      </span>
      <CopyButton text={hash} what={`full hash of ${what}`} compact />
    </span>
  );
}

export function TrailTimeline({ events }: { events: TrailEvent[] }) {
  if (events.length === 0) {
    return <p className="text-13 text-muted-foreground">Nothing recorded yet.</p>;
  }
  return (
    <Timeline>
      {events.map((e) => (
        <TimelineItem key={e.key} time={e.state === 'pending' ? fmtUtc(e.at).slice(0, 10) : fmtUtc(e.at)} dateTime={e.at ?? undefined} title={e.title} state={e.state}>
          {e.detail}
          {e.outcome && (
            <span className="mt-1 block">
              <StatusPill status={e.outcome} />
            </span>
          )}
          {e.quote && (
            <blockquote className="mt-1.5 line-clamp-4 border-l-2 border-border pl-2.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {e.quote}
            </blockquote>
          )}
          {e.hash && (
            <span className="mt-1 block">
              <HashChip hash={e.hash} what={e.title.toLowerCase()} />
            </span>
          )}
        </TimelineItem>
      ))}
    </Timeline>
  );
}

export function StepChecklist({
  action,
  onUpdated,
}: {
  action: ActionWithStatus;
  onUpdated: (a: ActionWithStatus) => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirmLast, setConfirmLast] = React.useState<string | null>(null);
  const pending = action.steps.filter((s) => s.status !== 'done');
  const isRemoval = action.actionType === 'request_removal' || action.actionType === 'make_private';

  async function complete(stepId: string) {
    const step = action.steps.find((s) => s.id === stepId);
    const updated = await api.post<ActionWithStatus>(`/actions/${action.id}/complete-step`, { stepId });
    onUpdated(updated);
    toast({ tone: 'success', title: `Step done: ${step?.title ?? 'step'}` });
  }

  async function onTick(stepId: string) {
    // The last open step on a removal marks the request as sent and starts the clock.
    if (isRemoval && pending.length === 1) {
      setConfirmLast(stepId);
      return;
    }
    setBusy(stepId);
    try {
      await complete(stepId);
    } catch (e) {
      toast({ tone: 'error', title: 'Could not mark the step done', description: errMsg(e, 'Please try again.') });
    } finally {
      setBusy(null);
    }
  }

  if (action.steps.length === 0) return null;
  const lastStep = action.steps.find((s) => s.id === confirmLast);
  return (
    <>
      <ol className="overflow-hidden rounded-md border border-border">
        {action.steps.map((s) => {
          const done = s.status === 'done';
          return (
            <li key={s.id} className="flex items-start gap-3 border-t border-border px-3 py-2.5 first:border-t-0">
              <button
                type="button"
                aria-pressed={done}
                aria-label={done ? `${s.title}: done` : `Mark “${s.title}” done`}
                disabled={done || busy !== null}
                onClick={() => onTick(s.id)}
                className={cn(
                  'hit-44 mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150',
                  done ? 'border-resolved bg-resolved text-background' : 'border-control hover:border-primary disabled:opacity-50',
                )}
              >
                {done && (
                  <svg aria-hidden width="10" height="10" viewBox="0 0 12 12">
                    <path d="M2 6.4 4.8 9.2 10 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cn('text-13 font-medium', done ? 'text-muted-foreground line-through decoration-subtle-foreground' : 'text-foreground')}>
                  {s.title}
                </p>
                {s.instructions && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{s.instructions}</p>}
              </div>
              {done && s.completedAt && (
                <span className="shrink-0 font-mono text-2xs tabular-nums text-subtle-foreground max-sm:hidden">{fmtUtc(s.completedAt).slice(0, 10)}</span>
              )}
            </li>
          );
        })}
      </ol>
      <ConfirmDialog
        open={confirmLast !== null}
        onClose={() => setConfirmLast(null)}
        onConfirm={async () => {
          try {
            await complete(confirmLast!);
          } catch (e) {
            throw new Error(errMsg(e, 'Could not mark the step done. Nothing was changed.'));
          }
        }}
        title="Mark the last step done?"
        item={lastStep?.title ?? 'Last step'}
        consequence="This records the request as sent by you and starts the broker’s 45-day response clock from today."
        reversibility={{ reversible: false, text: 'Steps cannot be un-ticked. Only confirm once you have actually sent the request.' }}
        next="It moves to In progress. We re-check the page ourselves and show you what we find."
        confirmLabel="Mark done"
      />
    </>
  );
}

export function RequestTemplate({ text, to, subject }: { text: string; to?: string | null; subject?: string | null }) {
  // Opens the person's own mail app; TwinID sends nothing.
  const mailto = to ? `mailto:${to}?subject=${encodeURIComponent(subject ?? '')}&body=${encodeURIComponent(text)}` : null;
  return (
    <div className="overflow-hidden rounded-md border border-border">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-1.5">
        <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {to ? <>To: {to}</> : <>Copy it into the broker&rsquo;s form or an email</>}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {mailto && (
            <a href={mailto} className={buttonClasses('outline', 'sm')}>
              Open in email
            </a>
          )}
          <CopyButton text={text} what="removal request" label="Copy request" />
        </span>
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap p-3 font-sans text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{text}</pre>
    </div>
  );
}

export function EvidenceSection({
  action,
  onUpdated,
  onReload,
}: {
  action: ActionWithStatus;
  onUpdated: (a: ActionWithStatus) => void;
  onReload: () => void | Promise<void>;
}) {
  const { toast } = useToast();
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const noteId = `evidence-note-${action.id}`;

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.post<ActionWithStatus>(`/actions/${action.id}/evidence`, { description: note.trim() });
      onUpdated(updated);
      setNote('');
      toast({ tone: 'success', title: 'Evidence note added', description: 'Stored with a timestamp and hash.' });
    } catch (err) {
      const msg = errMsg(err, 'Could not add the note. Please try again.');
      setError(msg);
      toast({ tone: 'error', title: 'Could not add the note', description: msg });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {action.evidence.length > 0 ? (
        <ul className="overflow-hidden rounded-md border border-border">
          {action.evidence.map((ev) => (
            <li key={ev.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-t border-border px-3 py-2 first:border-t-0">
              <span className="min-w-0 truncate text-13 text-foreground">{labelFor(EVIDENCE_TYPE_LABEL, ev.type)}</span>
              <span className="font-mono text-2xs tabular-nums text-subtle-foreground">{fmtUtc(ev.capturedAt)}</span>
              {ev.description && (
                <span className="col-span-2 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {humanize(prettyEvidence(ev.description).replace(/^Re-check:\s*/, ''))}
                </span>
              )}
              <span className="col-span-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <HashChip hash={ev.hash} what={labelFor(EVIDENCE_TYPE_LABEL, ev.type).toLowerCase()} />
                {ev.downloadPath && (
                  <a
                    href={apiUrl(ev.downloadPath)}
                    download
                    className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current sm:min-h-0"
                    aria-label={`Download file: ${labelFor(EVIDENCE_TYPE_LABEL, ev.type).toLowerCase()}, ${fmtUtc(ev.capturedAt)}`}
                  >
                    Download file
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-13 text-muted-foreground">No evidence yet.</p>
      )}

      <form onSubmit={addNote} className="space-y-2">
        <Field
          id={noteId}
          label="Evidence note"
          hint="A confirmation number, a reference, or what the broker told you. Stored with a timestamp and hash."
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
          error={error ?? undefined}
        />
        <Button type="submit" size="sm" variant="outline" loading={busy} disabled={!note.trim()}>
          Add note
        </Button>
      </form>
      <EvidenceUpload actionId={action.id} onUploaded={onReload} />
    </div>
  );
}
