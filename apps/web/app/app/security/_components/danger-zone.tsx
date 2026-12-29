'use client';

import { useState } from 'react';
import { accountApi, ApiError, type DeletionSchedule } from '../../../../lib/api';
import { Alert } from '../../../../components/ui/alert';
import { Button, buttonClasses } from '../../../../components/ui/button';
import { Card } from '../../../../components/ui/card';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { Field } from '../../../../components/ui/field';
import { useToast } from '../../../../components/ui/toast';
import { SettingRow } from './rows';

/** Mirrors DELETION_GRACE_PERIOD_DAYS on the API; the schedule response is authoritative. */
const GRACE_DAYS = 7;

const longDate = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso));

/**
 * Account deletion with a grace period. Scheduling revokes every session server-side,
 * so cancelling re-authenticates with email + password (+ TOTP when it is on).
 */
export function DangerZone({ email, mfaEnabled }: { email: string; mfaEnabled: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [schedule, setSchedule] = useState<DeletionSchedule | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const matches = typed.trim().toLowerCase() === email.toLowerCase();

  async function cancelDeletion(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await accountApi.cancelDeletion({ email, password, totp: mfaEnabled && totp ? totp.trim() : undefined });
      setPassword('');
      setTotp('');
      setCancelled(true);
      setSchedule(null);
      toast({ tone: 'success', title: 'Deletion cancelled', description: 'Your account is active again. Sign in to continue.' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel the deletion. Check your password and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (cancelled) {
    return (
      <Alert
        tone="success"
        title="Deletion cancelled. Your account is active again."
        action={
          <a href="/login" className={buttonClasses('outline', 'sm')}>
            Sign in
          </a>
        }
      >
        For your security you were signed out everywhere when the deletion was scheduled, so sign in again to continue.
      </Alert>
    );
  }

  if (schedule) {
    return (
      <Card>
        <div className="space-y-4 p-4">
          <Alert tone="warning" title="Your account is scheduled for deletion">
            Your profile, findings, evidence and stored files will be permanently deleted on{' '}
            <span className="font-mono font-medium text-foreground">{longDate(schedule.purgeAt)}</span>. You have been signed
            out on every device.
          </Alert>
          <form onSubmit={cancelDeletion} className="space-y-3" noValidate>
            <div>
              <h3 className="text-sm font-medium text-foreground">Changed your mind?</h3>
              <p className="mt-0.5 text-13 text-muted-foreground">
                Confirm your password before {longDate(schedule.purgeAt)} to cancel and keep everything as it is.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="cancel-password"
                label="Password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {mfaEnabled && (
                <Field
                  id="cancel-totp"
                  label="6-digit authenticator code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totp}
                  onChange={(e) => setTotp(e.target.value)}
                />
              )}
            </div>
            {error && (
              <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
                <span aria-hidden className="text-[9px] leading-4">◆</span>
                {error}
              </p>
            )}
            <Button type="submit" loading={busy} disabled={!password}>
              Cancel deletion
            </Button>
          </form>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <SettingRow
        title="Delete your account"
        description={`We schedule your profile, findings, evidence and stored files for permanent deletion after a ${GRACE_DAYS}-day grace period. You can cancel before then.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Delete account
          </Button>
        }
      />
      <ConfirmDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setTyped('');
        }}
        tone="destructive"
        title="Delete your TwinID account?"
        item={<span className="font-mono">{email}</span>}
        consequence="Schedules your profile and details, findings, evidence, uploaded files and page captures in storage, monitoring history and consent records for permanent deletion. Removal requests already sent to sites are not withdrawn."
        reversibility={{
          reversible: true,
          text: `For ${GRACE_DAYS} days you can cancel with your email and password. After that it is permanent.`,
        }}
        next="You are signed out on every device right away. Scheduled scans and monitoring stop."
        confirmLabel="Schedule deletion"
        cancelLabel="Keep my account"
        onConfirm={async () => {
          if (!matches) throw new Error('Type your account email exactly to confirm.');
          try {
            setSchedule(await accountApi.scheduleDeletion());
          } catch (e) {
            throw new Error(e instanceof ApiError ? e.message : 'The deletion was not scheduled. Nothing was changed.');
          }
        }}
      >
        <Field
          id="delete-confirm"
          label={`Type ${email} to confirm`}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </ConfirmDialog>
    </Card>
  );
}
