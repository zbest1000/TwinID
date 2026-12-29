'use client';

import * as React from 'react';
import { adminApi } from '../../../../lib/api';
import { useAuth } from '../../../../lib/auth-context';
import { Alert } from '../../../../components/ui/alert';
import { Button } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { Field, FieldGroup } from '../../../../components/ui/field';
import { Textarea } from '../../../../components/ui/textarea';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { useToast } from '../../../../components/ui/toast';
import { errorMessage, formatDateTime } from './shared';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Client-side floor so the audit trail carries a real reason (the API requires ≥1 char). */
const MIN_JUSTIFICATION = 20;

/** Must match apps/api/src/modules/admin/admin.service.ts breakGlass(). */
const NOTICE_TITLE = 'A support agent accessed your account';
const noticeMessage = (j: string) => `A TwinID support agent accessed your account. Reason: ${j}`;

interface Logged {
  targetUserId: string;
  justification: string;
  at: number;
}

export function BreakGlassTab() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [targetUserId, setTargetUserId] = React.useState('');
  const [justification, setJustification] = React.useState('');
  const [touched, setTouched] = React.useState({ target: false, justification: false });
  const [confirming, setConfirming] = React.useState(false);
  const [log, setLog] = React.useState<Logged[]>([]);

  const target = targetUserId.trim();
  const reason = justification.trim();
  const targetError = !target ? 'Enter the user id of the account you need to access.' : !UUID_RE.test(target) ? 'That is not a valid user id (UUID).' : undefined;
  const reasonError =
    reason.length < MIN_JUSTIFICATION
      ? `Explain why this access is needed (at least ${MIN_JUSTIFICATION} characters, ${Math.max(0, MIN_JUSTIFICATION - reason.length)} to go).`
      : undefined;
  const valid = !targetError && !reasonError;
  const latest = log[0];

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setTouched({ target: true, justification: true });
    if (valid) setConfirming(true);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Record break-glass access</CardTitle>
          <CardDescription>
            For emergencies only, such as an account takeover or a legal request. Every use is permanent in the audit log and the person is told.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit} noValidate>
            <Field
              id="break-glass-target"
              label="Target user id"
              placeholder="00000000-0000-0000-0000-000000000000"
              autoComplete="off"
              spellCheck={false}
              className="[&_input]:font-mono"
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, target: true }))}
              error={touched.target ? targetError : undefined}
              hint="The account's user id from the support ticket. Not an email address."
              required
            />
            <FieldGroup
              label="Justification"
              htmlFor="break-glass-justification"
              hint={`Required. Recorded word for word and shown to the person. ${reason.length}/${MIN_JUSTIFICATION}+ characters.`}
              error={touched.justification ? reasonError : undefined}
            >
              <Textarea
                id="break-glass-justification"
                placeholder="e.g. Ticket #4821: user locked out after suspected account takeover; verifying recent sign-ins."
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, justification: true }))}
                aria-invalid={touched.justification && reasonError ? true : undefined}
                required
                rows={4}
              />
            </FieldGroup>
            <Button type="submit" variant="destructive">
              Review and record access
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-4">
        {latest && (
          <Alert tone="success" title="Break-glass access recorded">
            Logged at <span className="font-mono">{formatDateTime(latest.at)}</span> for user{' '}
            <span className="font-mono [overflow-wrap:anywhere]">{latest.targetUserId}</span>. If the account has an identity profile, the person now has an
            alert explaining the access.
          </Alert>
        )}

        <Card tone="raised">
          <CardHeader>
            <CardTitle>What will be recorded</CardTitle>
            <CardDescription>This preview updates as you type.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="label-caps mb-1.5">Audit log entry (tamper-evident, permanent)</p>
              <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-13">
                <dt className="text-subtle-foreground">Action</dt>
                <dd className="font-mono text-xs text-foreground">admin.break_glass</dd>
                <dt className="text-subtle-foreground">By</dt>
                <dd className="text-foreground [overflow-wrap:anywhere]">{user.email} (admin)</dd>
                <dt className="text-subtle-foreground">Target user</dt>
                <dd className="font-mono text-xs text-foreground [overflow-wrap:anywhere]">{target || <span className="text-subtle-foreground">not entered</span>}</dd>
                <dt className="text-subtle-foreground">Justification</dt>
                <dd className="whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{reason || <span className="text-subtle-foreground">not entered</span>}</dd>
                <dt className="text-subtle-foreground">Also stored</dt>
                <dd className="text-muted-foreground">Time, your IP address and browser</dd>
              </dl>
            </div>
            <div>
              <p className="label-caps mb-1.5">Alert the person receives</p>
              <div className="rounded-md border border-border bg-surface-1 p-3">
                <p className="text-13 font-medium text-foreground">{NOTICE_TITLE}</p>
                <p className="mt-0.5 whitespace-pre-wrap text-13 text-muted-foreground [overflow-wrap:anywhere]">
                  {noticeMessage(reason || '…')}
                </p>
              </div>
              <p className="mt-1.5 text-xs text-subtle-foreground">
                Sent to the account&apos;s alerts if it has an identity profile. Accounts without one get the audit entry only.
              </p>
            </div>
          </CardContent>
        </Card>

        {log.length > 1 && (
          <Card>
            <CardHeader>
              <CardTitle>Recorded this session</CardTitle>
            </CardHeader>
            <CardContent className="px-0 pb-1">
              <ul className="divide-y divide-border border-t border-border">
                {log.map((l) => (
                  <li key={l.at} className="px-4 py-2 text-13">
                    <span className="font-mono text-xs text-muted-foreground">{formatDateTime(l.at)}</span>{' '}
                    <span className="font-mono text-xs text-foreground">{l.targetUserId}</span>
                    <p className="truncate text-xs text-subtle-foreground">{l.justification}</p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        tone="destructive"
        title="Record break-glass access to this account?"
        item={<span className="font-mono text-xs">{target}</span>}
        consequence={
          <>
            Writes an audit entry under your account with this justification: <q className="italic">{reason}</q>, and alerts the person that a support agent
            accessed their account.
          </>
        }
        reversibility={{ reversible: false, text: 'Audit entries are permanent and the alert cannot be recalled.' }}
        next="The entry is written immediately. Proceed only with the access the justification covers."
        confirmLabel="Record access"
        onConfirm={async () => {
          try {
            await adminApi.breakGlass({ targetUserId: target, justification: reason });
          } catch (e) {
            throw new Error(errorMessage(e, 'Break-glass access was not recorded. Try again.'));
          }
          setLog((l) => [{ targetUserId: target, justification: reason, at: Date.now() }, ...l]);
          setTargetUserId('');
          setJustification('');
          setTouched({ target: false, justification: false });
          toast({ tone: 'success', title: 'Break-glass access recorded', description: 'The audit entry is written.' });
        }}
      />
    </div>
  );
}
