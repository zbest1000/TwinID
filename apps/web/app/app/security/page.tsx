'use client';

import { useCallback, useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { useAuth } from '../../../lib/auth-context';
import { accountApi, api, ApiError, type DeletionSchedule } from '../../../lib/api';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Field } from '../../../components/ui/field';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';

// Contract for GET /auth/passkey/list (server hydration for F29 — local state
// alone lies after a reload).
interface PasskeyList {
  count: number;
  credentials: Array<{ id: string; createdAt: string }>;
}

export default function SecurityPage() {
  const { user } = useAuth();
  const [passkeys, setPasskeys] = useState<PasskeyList | null>(null);
  const [passkeysUnknown, setPasskeysUnknown] = useState(false);

  const loadPasskeys = useCallback(async () => {
    try {
      const res = await api.get<PasskeyList>('/auth/passkey/list');
      setPasskeys(res ?? { count: 0, credentials: [] });
      setPasskeysUnknown(false);
    } catch {
      // Endpoint not deployed yet (404) or unreachable — show "unknown", never a lie.
      setPasskeys(null);
      setPasskeysUnknown(true);
    }
  }, []);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const passkeyCount = passkeys?.count ?? 0;
  const passkeyActive = passkeyCount > 0;
  const passkeyUnknown = passkeysUnknown && !passkeyActive;
  const factorsOn = (user.mfaEnabled ? 1 : 0) + (passkeyActive ? 1 : 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Security</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Add a second factor so a stolen password isn&rsquo;t enough to get in.
          </p>
        </div>
        <Badge tone={factorsOn > 0 ? 'success' : 'warning'}>
          {factorsOn} of 2 factors active
        </Badge>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <MfaCard enabled={user.mfaEnabled} />
        <PasskeyCard passkeys={passkeys} unknown={passkeyUnknown} onChanged={loadPasskeys} />
      </div>

      <AccountSecurityCard
        email={user.email}
        emailVerified={user.emailVerified}
        mfaEnabled={user.mfaEnabled}
        passkeyActive={passkeyActive}
        passkeyUnknown={passkeyUnknown}
      />

      <DangerZoneCard email={user.email} mfaEnabled={user.mfaEnabled} />
    </div>
  );
}

/** Small status chip used in each factor card header. */
function StatusChip({ active }: { active: boolean }) {
  return active ? (
    <Badge tone="success">Active</Badge>
  ) : (
    <Badge tone="neutral" glyph={false}>
      Not configured
    </Badge>
  );
}

function MfaCard({ enabled }: { enabled: boolean }) {
  const { refresh } = useAuth();
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauth, setOtpauth] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const active = enabled || done;

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ secret: string; otpauthUri: string }>('/auth/mfa/setup');
      setSecret(res.secret);
      setOtpauth(res.otpauthUri);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start MFA setup.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/mfa/verify', { token: code });
      setDone(true);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Authenticator app (TOTP)</CardTitle>
          <div className="flex shrink-0 items-center gap-1.5">
            {!active && (
              <Badge tone="primary" glyph={false}>
                Recommended
              </Badge>
            )}
            <StatusChip active={active} />
          </div>
        </div>
        <CardDescription>Use an app like 1Password, Google Authenticator, or Authy.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {active ? (
          <Alert tone="success">Two-factor authentication is on for your account.</Alert>
        ) : !secret ? (
          <Button onClick={start} loading={busy}>
            Set up authenticator
          </Button>
        ) : (
          <>
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
              <p className="mb-1 font-medium">1. Add this secret to your authenticator app</p>
              <code className="block break-all rounded bg-card px-2 py-1 font-mono text-xs">{secret}</code>
              {otpauth && (
                <p className="mt-2 break-all text-xs text-muted-foreground">
                  Or use this setup URI: <span className="font-mono">{otpauth}</span>
                </p>
              )}
            </div>
            <form onSubmit={verify} className="space-y-3">
              <Field
                id="mfa-code"
                label="2. Enter the 6-digit code it shows"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
              <Button type="submit" loading={busy}>
                Verify &amp; enable
              </Button>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PasskeyCard({
  passkeys,
  unknown,
  onChanged,
}: {
  passkeys: PasskeyList | null;
  unknown: boolean;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const count = passkeys?.count ?? 0;
  const active = count > 0 || status === 'ok';

  async function addPasskey() {
    setBusy(true);
    setStatus('idle');
    try {
      const options = await api.post<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        '/auth/passkey/register/options',
      );
      const response = await startRegistration({ optionsJSON: options });
      await api.post('/auth/passkey/register', { response });
      setStatus('ok');
      setMessage('Passkey added. You can use it to sign in on this device.');
      onChanged();
    } catch (e) {
      setStatus('error');
      setMessage(
        e instanceof ApiError
          ? e.message
          : 'Passkey setup was cancelled or is unavailable in this browser.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Passkey</CardTitle>
          {unknown && !active ? (
            <Badge tone="neutral" glyph={false}>
              Status unknown
            </Badge>
          ) : (
            <StatusChip active={active} />
          )}
        </div>
        <CardDescription>
          Sign in with Face ID, Touch ID, Windows Hello, or a security key — no password to phish.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {status === 'ok' && <Alert tone="success">{message}</Alert>}
        {status === 'error' && <Alert tone="error">{message}</Alert>}
        {unknown && !active && (
          <p className="text-sm text-muted-foreground">
            We couldn&rsquo;t confirm whether this account has passkeys registered. You can still
            add one below.
          </p>
        )}
        {count > 0 && (
          <div className="rounded-md border border-border">
            <p className="border-b border-border bg-muted/40 px-3 py-2 text-sm font-medium">
              {count} passkey{count === 1 ? '' : 's'} registered
            </p>
            <ul className="divide-y divide-border">
              {passkeys?.credentials.map((c, i) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">Passkey {i + 1}</span>
                  <span className="text-xs text-muted-foreground">
                    Added {new Date(c.createdAt).toLocaleDateString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Button onClick={addPasskey} loading={busy} variant="outline" size={active ? 'sm' : 'md'}>
          {active ? 'Add another passkey' : 'Add a passkey'}
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Secondary panel that fills the canvas: a dense at-a-glance summary of the account's
 * security posture. Passkey status is hydrated from the server (F29); recovery codes
 * aren't built yet, so they're labeled honestly rather than advertised with a dead button.
 */
function AccountSecurityCard({
  email,
  emailVerified,
  mfaEnabled,
  passkeyActive,
  passkeyUnknown,
}: {
  email: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  passkeyActive: boolean;
  passkeyUnknown: boolean;
}) {
  const hasFactor = mfaEnabled || passkeyActive;
  const rows: Array<{ label: string; value: string; tone: 'success' | 'warning' | 'neutral' }> = [
    {
      label: 'Account email',
      value: emailVerified ? 'Verified' : 'Unverified',
      tone: emailVerified ? 'success' : 'warning',
    },
    {
      label: 'Authenticator app',
      value: mfaEnabled ? 'Active' : 'Off',
      tone: mfaEnabled ? 'success' : 'neutral',
    },
    {
      label: 'Passkey',
      value: passkeyActive ? 'Active' : passkeyUnknown ? 'Unknown' : 'Off',
      tone: passkeyActive ? 'success' : 'neutral',
    },
    {
      label: 'Recovery codes',
      value: 'Not available yet',
      tone: 'neutral',
    },
  ];

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Account security</CardTitle>
          <Badge tone={hasFactor ? 'success' : 'warning'}>
            {hasFactor ? 'Protected' : 'At risk'}
          </Badge>
        </div>
        <CardDescription className="truncate">{email}</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <ul className="divide-y divide-border border-t border-border">
          {rows.map((r) => (
            <li
              key={r.label}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-muted/60"
            >
              <span className="min-w-0 truncate text-sm font-medium">{r.label}</span>
              <Badge tone={r.tone} glyph={r.tone !== 'neutral'}>
                {r.value}
              </Badge>
            </li>
          ))}
        </ul>

        <div className="border-t border-border p-4">
          <p className="mb-1 text-sm font-medium">Recovery codes</p>
          <p className="mb-3 text-xs text-muted-foreground">
            One-time codes that get you back in if you lose your phone or security key.
          </p>
          <EmptyState
            title="Recovery codes aren’t available yet"
            description={
              hasFactor
                ? 'TwinID doesn’t support recovery codes yet. Until it does, keep access to your authenticator or passkey — contact support if you get locked out.'
                : 'Turn on the authenticator app or a passkey above first. Recovery codes themselves aren’t supported yet.'
            }
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** Mirrors DELETION_GRACE_PERIOD_DAYS on the API; the schedule response is authoritative. */
const GRACE_DAYS = 7;

function formatPurgeDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

/**
 * Danger zone (brief §14): the destructive action gets an explicit confirmation
 * that names the item, states the consequence, whether it's reversible, and how
 * long it takes. Deleting revokes every session server-side, so the cancel flow
 * re-authenticates with the account password (+ TOTP when MFA is on).
 */
function DangerZoneCard({ email, mfaEnabled }: { email: string; mfaEnabled: boolean }) {
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'scheduled' | 'cancelled'>('idle');
  const [confirmText, setConfirmText] = useState('');
  const [schedule, setSchedule] = useState<DeletionSchedule | null>(null);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirmed = confirmText.trim().toLowerCase() === email.toLowerCase();

  async function scheduleDeletion(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await accountApi.scheduleDeletion();
      setSchedule(res);
      setPhase('scheduled');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not schedule the deletion.');
    } finally {
      setBusy(false);
    }
  }

  async function cancelDeletion(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await accountApi.cancelDeletion({
        email,
        password,
        totp: mfaEnabled && totp ? totp : undefined,
      });
      setPassword('');
      setTotp('');
      setPhase('cancelled');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel the deletion.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="min-w-0 border-destructive/40">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-destructive">Danger zone</CardTitle>
          {phase === 'scheduled' && <Badge tone="warning">Deletion scheduled</Badge>}
        </div>
        <CardDescription>
          Permanently delete this account and every trace of your digital-twin data.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}

        {phase === 'idle' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3">
            <p className="min-w-0 text-sm text-muted-foreground">
              Erases your identity profile, findings, evidence, and monitoring history.
              Reversible for {GRACE_DAYS} days, then permanent.
            </p>
            <Button variant="destructive" size="sm" onClick={() => setPhase('confirm')}>
              Delete account
            </Button>
          </div>
        )}

        {phase === 'confirm' && (
          <form onSubmit={scheduleDeletion} className="space-y-4">
            <Alert tone="warning" title={`Delete the account ${email}?`}>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-sm">
                <li>
                  <span className="font-medium text-foreground">What is deleted:</span> your identity
                  profile and aliases, all findings and evidence, monitoring history, and consent
                  records.
                </li>
                <li>
                  <span className="font-medium text-foreground">Reversible?</span> Yes — for{' '}
                  {GRACE_DAYS} days you can cancel with your password. After that the purge is
                  permanent and cannot be undone.
                </li>
                <li>
                  <span className="font-medium text-foreground">How long it takes:</span> you are
                  signed out everywhere immediately (a few seconds); the permanent purge runs
                  automatically once the {GRACE_DAYS}-day grace period ends.
                </li>
              </ul>
            </Alert>
            <Field
              id="delete-confirm"
              label={`Type your account email (${email}) to confirm`}
              autoComplete="off"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              required
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="destructive" loading={busy} disabled={!confirmed}>
                Schedule deletion
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setPhase('idle');
                  setConfirmText('');
                  setError(null);
                }}
              >
                Keep my account
              </Button>
            </div>
          </form>
        )}

        {phase === 'scheduled' && schedule && (
          <>
            <Alert tone="warning" title="Your account is scheduled for deletion.">
              Everything will be permanently erased on{' '}
              <span className="font-medium text-foreground">{formatPurgeDate(schedule.purgeAt)}</span>.
              You have been signed out on every device.
            </Alert>
            <form onSubmit={cancelDeletion} className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
              <p className="text-sm font-medium">Changed your mind?</p>
              <p className="text-xs text-muted-foreground">
                Confirm your password before {formatPurgeDate(schedule.purgeAt)} to cancel the
                deletion and reactivate this account.
              </p>
              <Field
                id="cancel-password"
                label="Password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {mfaEnabled && (
                <Field
                  id="cancel-totp"
                  label="6-digit authenticator code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totp}
                  onChange={(e) => setTotp(e.target.value)}
                  required
                />
              )}
              <Button type="submit" variant="outline" loading={busy}>
                Cancel deletion
              </Button>
            </form>
          </>
        )}

        {phase === 'cancelled' && (
          <Alert tone="success" title="Deletion cancelled — your account is active again.">
            For security you were signed out everywhere, so you&rsquo;ll need to sign back in.
            <span className="mt-2 block">
              <a href="/login" className={buttonClasses('outline', 'sm')}>
                Go to sign in
              </a>
            </span>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
