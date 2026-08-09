'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  api,
  ApiError,
  type ActionDetail,
  type RemovalAuthorization,
  type RemovalThread,
} from '../../../lib/api';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Alert } from '../../../components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Field } from '../../../components/ui/field';
import { Input } from '../../../components/ui/input';
import { Checkbox } from '../../../components/ui/checkbox';
import { EmptyState } from '../../../components/ui/empty-state';
import { EvidenceUpload } from '../../../components/evidence-upload';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn, safeHref } from '../../../lib/utils';

const TYPE_LABEL: Record<ActionDetail['actionType'], string> = {
  keep: 'Keep',
  monitor: 'Monitor',
  make_private: 'Make private',
  request_removal: 'Request removal',
};

const VERIFY_LABEL: Record<string, { text: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  verified_removed: { text: 'Verified removed', tone: 'success' },
  still_present: { text: 'Still present', tone: 'danger' },
  reappeared: { text: 'Reappeared', tone: 'warning' },
  unverifiable: { text: 'Unverifiable', tone: 'neutral' },
};

export default function ActionsPage() {
  const { user } = useAuth();
  const [actions, setActions] = useState<ActionDetail[]>([]);
  const [auth, setAuth] = useState<RemovalAuthorization | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    try {
      const [acts, authz] = await Promise.all([
        api.get<ActionDetail[]>('/actions'),
        api.get<RemovalAuthorization>('/removal/authorization').catch(() => null),
      ]);
      setActions(acts);
      setAuth(authz);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load actions.');
    } finally {
      setLoading(false);
    }
  }, [user.emailVerified]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!user.emailVerified) {
    return <Alert tone="warning" title="Verify your email first">Actions appear here after you start working on a finding.</Alert>;
  }

  const completed = actions.filter((a) => a.actionStatus === 'completed').length;
  const inFlight = actions.filter((a) =>
    ['submitted', 'awaiting_response', 'responded'].includes(a.actionStatus),
  ).length;
  const removals = actions.filter((a) => a.actionType === 'request_removal').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Actions</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Guided removal and privacy workflows. TwinID drafts the request, tracks evidence, and —
            with your authorization — can submit it for you and monitor the response.
          </p>
        </div>
        <Link href="/app/findings" className={buttonClasses('outline', 'sm')}>
          View findings
        </Link>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Open actions" value={actions.length} />
        <Kpi label="Removal requests" value={removals} />
        <Kpi label="In flight" value={inFlight} accent={inFlight > 0 ? 'warning' : undefined} />
        <Kpi label="Completed" value={completed} accent={completed > 0 ? 'success' : undefined} />
      </div>

      {auth && <AuthorizationPanel auth={auth} onChange={load} />}

      {loading ? (
        <LoadingRows variant="cards" />
      ) : actions.length === 0 ? (
        <EmptyState
          title="No actions yet"
          description="Go to Findings, confirm something is yours, and choose what to do about it."
          action={
            <Link href="/app/findings" className={buttonClasses('primary', 'sm')}>
              View findings
            </Link>
          }
        />
      ) : (
        <ul className="space-y-4">
          {actions.map((a) => (
            <li key={a.id}>
              <ActionCard action={a} authorized={auth?.authorized ?? false} onChange={load} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  accent,
}: {
  label: string;
  value: number | string;
  accent?: 'danger' | 'success' | 'warning';
}) {
  const accentColor =
    accent === 'danger'
      ? 'text-destructive'
      : accent === 'success'
        ? 'text-success'
        : accent === 'warning'
          ? 'text-warning-foreground'
          : '';
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums tracking-tight', accentColor)}>{value}</p>
    </div>
  );
}

function AuthorizationPanel({
  auth,
  onChange,
}: {
  auth: RemovalAuthorization;
  onChange: () => void;
}) {
  const [name, setName] = useState(auth.authorizedName ?? '');
  const [cc, setCc] = useState(auth.ccClient);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  async function authorize() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/removal/authorization', { authorizedName: name, ccClient: cc });
      setEditing(false);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your authorization.');
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await api.del('/removal/authorization');
      setConfirmRevoke(false);
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not revoke the authorization.');
    } finally {
      setBusy(false);
    }
  }

  if (auth.authorized && !editing) {
    return (
      <Card>
        <CardContent className="space-y-3 pt-4">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="success">Agent authorized</Badge>
                {auth.ccClient && <Badge tone="neutral">You’re CC’d</Badge>}
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                TwinID may submit your approved removal requests as{' '}
                <strong className="text-foreground">{auth.authorizedName}</strong>. We never promise
                removal, and you can revoke this anytime.
              </p>
            </div>
            {!confirmRevoke && (
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmRevoke(true)}>
                  Revoke
                </Button>
              </div>
            )}
          </div>
          {confirmRevoke && (
            <div className="space-y-3 border-t border-border pt-3">
              <Alert tone="warning" title={`Revoke TwinID’s authorization to act as ${auth.authorizedName}?`}>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                  <li>
                    <span className="font-medium text-foreground">What changes:</span> TwinID stops
                    submitting new removal requests on your behalf. Requests already sent stay sent
                    and we keep tracking their responses.
                  </li>
                  <li>
                    <span className="font-medium text-foreground">Reversible?</span> Yes — you can
                    re-authorize anytime.
                  </li>
                </ul>
              </Alert>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" loading={busy} onClick={revoke}>
                  Revoke authorization
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRevoke(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Authorize TwinID to act on your behalf</CardTitle>
        <CardDescription>
          This lets TwinID submit your <em>approved</em> removal requests for you and monitor the
          responses. It&rsquo;s a formal authorized-agent step — we never promise removal, and you
          can revoke it anytime.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <Field
          id="authName"
          label="Name to authorize (your legal name)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-muted/60">
          <Checkbox checked={cc} onChange={(e) => setCc(e.target.checked)} />
          CC me on every request so I see all correspondence
        </label>
        <div className="flex gap-2">
          <Button size="sm" loading={busy} disabled={!name.trim()} onClick={authorize}>
            Authorize TwinID
          </Button>
          {editing && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ActionCard({
  action,
  authorized,
  onChange,
}: {
  action: ActionDetail;
  authorized: boolean;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState('');
  const [thread, setThread] = useState<RemovalThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const verify = action.verification ? VERIFY_LABEL[action.verification.status] : null;
  const submitted = ['submitted', 'awaiting_response', 'responded', 'rejected'].includes(
    action.actionStatus,
  );
  const canSubmit = action.actionType === 'request_removal' && action.userApproved;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That didn’t work. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function loadThread() {
    setBusy('thread');
    setError(null);
    try {
      setThread(await api.get<RemovalThread>(`/removal/thread?actionId=${action.id}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the correspondence.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardContent className="space-y-4 pt-4">
        {error && <Alert tone="error">{error}</Alert>}

        {/* Header row */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="primary" glyph={false}>{TYPE_LABEL[action.actionType]}</Badge>
              <Badge tone={action.actionStatus === 'completed' ? 'success' : 'neutral'} glyph={false}>
                {action.actionStatus.replace('_', ' ')}
              </Badge>
              {verify && <Badge tone={verify.tone}>{verify.text}</Badge>}
            </div>
            <p className="mt-2 truncate text-sm font-semibold">{action.finding.title ?? 'Finding'}</p>
            <a
              href={safeHref(action.finding.sourceUrl)}
              target="_blank"
              rel="noreferrer noopener"
              className="block truncate text-xs text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground"
            >
              {action.finding.sourceUrl}
            </a>
          </div>
          <div className="flex shrink-0 gap-2">
            {!action.userApproved && action.actionType === 'request_removal' && (
              <Button size="sm" loading={busy === 'approve'} onClick={() => run('approve', () => api.post(`/actions/${action.id}/approve`))}>
                Approve &amp; start
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              loading={busy === 'verify'}
              onClick={() => run('verify', () => api.post(`/verification/start`, { findingId: action.finding.id }))}
            >
              Verify
            </Button>
          </div>
        </div>

        {/* Steps — hairline-bordered container, hover per row */}
        {action.steps.length > 0 && (
          <div className="overflow-hidden rounded-md border border-border">
            <ol className="divide-y divide-border">
              {action.steps.map((s) => (
                <li key={s.id} className="flex items-start gap-3 px-3 py-2 transition-colors hover:bg-muted/60">
                  <button
                    type="button"
                    aria-pressed={s.status === 'done'}
                    aria-label={s.status === 'done' ? `${s.title} (done)` : `Mark "${s.title}" done`}
                    disabled={busy !== null || s.status === 'done'}
                    onClick={() => run(`step-${s.id}`, () => api.post(`/actions/${action.id}/complete-step`, { stepId: s.id }))}
                    className={
                      s.status === 'done'
                        ? 'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-xs text-success-foreground'
                        : 'mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded-full border border-input hover:border-primary'
                    }
                  >
                    {s.status === 'done' ? '✓' : ''}
                  </button>
                  <div className="min-w-0">
                    <p className={'text-sm font-medium' + (s.status === 'done' ? ' text-muted-foreground line-through' : '')}>{s.title}</p>
                    {s.instructions && <p className="text-xs text-muted-foreground">{s.instructions}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Email template — Copy reads as an outline control */}
        {action.emailTemplate && (
          <div className="overflow-hidden rounded-md border border-border">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
              <span className="text-xs font-medium">Removal request (copy &amp; send)</span>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(action.emailTemplate ?? '');
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    setError('Could not copy to the clipboard. Select the text below and copy it manually.');
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap p-3 text-xs text-muted-foreground">{action.emailTemplate}</pre>
          </div>
        )}

        {/* Evidence — hash IDs in muted mono */}
        {action.evidence.length > 0 && (
          <div className="overflow-hidden rounded-md border border-border">
            <div className="border-b border-border bg-muted/40 px-3 py-2 text-xs font-medium">
              Evidence ({action.evidence.length})
            </div>
            <ul className="divide-y divide-border">
              {action.evidence.map((e) => (
                <li key={e.id} className="flex items-center gap-2 px-3 py-1.5 text-sm transition-colors hover:bg-muted/60">
                  <span className="font-mono text-xs">{e.type.replace('_', ' ')}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">#{e.hash.slice(0, 10)}</span>
                  {e.description && <span className="min-w-0 truncate text-muted-foreground">— {e.description}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Submit on behalf + correspondence (request_removal only) */}
        {canSubmit && (
          <div className="rounded-md border border-primary/30 bg-primary/[0.04] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">Let TwinID send this for you</p>
                <p className="text-xs text-muted-foreground">
                  {authorized
                    ? 'We’ll submit it on your behalf, CC you if you chose to, and track the broker’s response here.'
                    : 'Authorize TwinID above to enable sending on your behalf.'}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                {submitted ? (
                  <Button size="sm" variant="outline" loading={busy === 'thread'} onClick={loadThread}>
                    View correspondence
                  </Button>
                ) : (
                  !confirmSubmit && (
                    <Button size="sm" disabled={!authorized} onClick={() => setConfirmSubmit(true)}>
                      Submit on my behalf
                    </Button>
                  )
                )}
              </div>
            </div>

            {confirmSubmit && !submitted && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                <Alert tone="warning" title="Send this removal request on your behalf?">
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                    <li>
                      <span className="font-medium text-foreground">What is sent:</span> the removal
                      request for{' '}
                      <span className="font-medium text-foreground">
                        {action.finding.title ?? action.finding.sourceUrl}
                      </span>{' '}
                      — an email to the data broker, sent by TwinID as your authorized agent.
                    </li>
                    <li>
                      <span className="font-medium text-foreground">Reversible?</span> No — an email
                      can’t be unsent. The request itself doesn’t delete anything; the broker
                      decides, and we track their response here.
                    </li>
                  </ul>
                </Alert>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    loading={busy === 'submit'}
                    onClick={() =>
                      run('submit', async () => {
                        await api.post('/removal/submit', { actionId: action.id });
                        setConfirmSubmit(false);
                      })
                    }
                  >
                    Yes, send it
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => setConfirmSubmit(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {thread && (
              <ul className="mt-3 space-y-2 border-t border-border pt-3">
                {thread.messages.length === 0 && (
                  <li className="text-sm text-muted-foreground">No messages yet.</li>
                )}
                {thread.messages.map((m) => (
                  <li key={m.id} className="text-sm">
                    <span
                      className={
                        m.direction === 'outbound'
                          ? 'mr-2 inline-block rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground'
                          : 'mr-2 inline-block rounded bg-success px-1.5 py-0.5 text-[10px] font-medium text-success-foreground'
                      }
                    >
                      {m.direction === 'outbound' ? 'Sent' : 'Reply'}
                    </span>
                    <span className="font-medium">{m.subject ?? '(no subject)'}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      · {m.direction === 'outbound' ? `to ${m.to}` : `from ${m.from}`}
                    </span>
                    {m.body && (
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{m.body}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Add after-evidence */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Input
            className="min-w-[12rem] flex-1"
            placeholder="Add evidence (e.g. confirmation #, link, note)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={!note.trim() || busy !== null}
            loading={busy === 'evidence'}
            onClick={() => run('evidence', async () => {
              await api.post(`/actions/${action.id}/evidence`, { description: note });
              setNote('');
            })}
          >
            Add evidence
          </Button>
        </div>

        {/* Upload a real evidence file (image/PDF) → object storage, hashed. */}
        <div className="border-t border-border pt-3">
          <EvidenceUpload actionId={action.id} onUploaded={() => run('evidence', async () => {})} />
        </div>
      </CardContent>
    </Card>
  );
}
