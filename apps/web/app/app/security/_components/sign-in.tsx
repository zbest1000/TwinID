'use client';

import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api, ApiError, type PasskeyList } from '../../../../lib/api';
import { useAuth } from '../../../../lib/auth-context';
import { Button } from '../../../../components/ui/button';
import { Field } from '../../../../components/ui/field';
import { Skeleton } from '../../../../components/ui/skeleton';
import { useToast } from '../../../../components/ui/toast';
import { QrCode } from './qr-code';
import { OnOff, SettingRow } from './rows';

const dateFmt = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));

export function EmailRow({ email, verified }: { email: string; verified: boolean }) {
  return (
    <SettingRow
      title="Email"
      status={<OnOff on={verified} onLabel="Confirmed" offLabel="Not confirmed" />}
      description={<span className="[overflow-wrap:anywhere]">{email}</span>}
    />
  );
}

/** Password changes go through the emailed reset link (POST /auth/password/reset/request). */
export function PasswordRow({ email }: { email: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    try {
      await api.post('/auth/password/reset/request', { email });
      setSent(true);
      toast({ tone: 'success', title: 'Reset link sent', description: `Check ${email}. The link expires after a short time.` });
    } catch (e) {
      toast({ tone: 'error', title: 'The link was not sent', description: e instanceof ApiError ? e.message : 'Try again in a moment.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingRow
      title="Password"
      description={
        sent ? (
          <span>
            <span aria-hidden className="text-resolved">✓ </span>
            We emailed you a link to change your password.
          </span>
        ) : (
          'To change it, we email you a secure link.'
        )
      }
      actions={
        <Button variant="outline" size="sm" loading={busy} onClick={send}>
          {sent ? 'Send again' : 'Email me a change link'}
        </Button>
      }
    />
  );
}

function groupSecret(s: string) {
  return s.replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') ?? s;
}

/** TOTP enrolment: QR (rendered locally) + manual key + verify. No disable endpoint exists, so none is offered. */
export function AuthenticatorRow({ enabled }: { enabled: boolean }) {
  const { refresh } = useAuth();
  const { toast } = useToast();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'start' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const on = enabled || done;

  async function start() {
    setBusy('start');
    setError(null);
    try {
      setSetup(await api.post<{ secret: string; otpauthUri: string }>('/auth/mfa/setup'));
    } catch (e) {
      toast({ tone: 'error', title: 'Setup did not start', description: e instanceof ApiError ? e.message : 'Try again.' });
    } finally {
      setBusy(null);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    const token = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(token)) {
      setError('Enter the 6-digit code your app shows.');
      return;
    }
    setBusy('verify');
    setError(null);
    try {
      await api.post('/auth/mfa/verify', { token });
      setDone(true);
      setSetup(null);
      toast({ tone: 'success', title: 'Authenticator app turned on', description: 'You will be asked for a code when you sign in.' });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work. Check the time on your phone and try again.');
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ tone: 'success', title: 'Setup key copied' });
    } catch {
      toast({ tone: 'error', title: 'Could not copy', description: 'Select the key and copy it by hand.' });
    }
  }

  return (
    <SettingRow
      title="Authenticator app"
      status={<OnOff on={on} />}
      description={
        on
          ? 'Sign-in asks for a 6-digit code from your app, so a stolen password is not enough.'
          : 'Ask for a 6-digit code from an app such as 1Password, Google Authenticator or Authy when you sign in.'
      }
      actions={
        !on && !setup ? (
          <Button size="sm" loading={busy === 'start'} onClick={start}>
            Set up
          </Button>
        ) : undefined
      }
    >
      {setup && !on && (
        <div className="mt-4 rounded-md border border-border bg-surface-2/40 p-4">
          <ol className="grid gap-5 md:grid-cols-[auto_minmax(0,1fr)] md:gap-6">
            <li className="space-y-2">
              <p className="text-13 font-medium text-foreground">
                <span className="mr-1.5 font-mono text-subtle-foreground">1</span>Scan with your app
              </p>
              <div className="w-fit rounded-md border border-border p-1">
                <QrCode value={setup.otpauthUri} label="QR code to add TwinID to your authenticator app" />
              </div>
            </li>
            <li className="min-w-0 space-y-4">
              <div className="space-y-1.5">
                <p className="text-13 font-medium text-foreground">
                  <span className="mr-1.5 font-mono text-subtle-foreground md:hidden">1</span>Can&rsquo;t scan? Enter this key
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 break-all rounded-md border border-border bg-surface-1 px-2.5 py-1.5 font-mono text-13 tracking-wide text-foreground">
                    {groupSecret(setup.secret)}
                  </code>
                  <Button variant="ghost" size="sm" onClick={() => copy(setup.secret)}>
                    Copy key
                  </Button>
                </div>
                <p className="text-xs text-subtle-foreground">
                  Time-based, 6 digits, every 30 seconds.{' '}
                  <a href={setup.otpauthUri} className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
                    Open in an authenticator on this device
                  </a>
                </p>
              </div>
              <form onSubmit={verify} className="space-y-2" noValidate>
                <p className="text-13 font-medium text-foreground">
                  <span className="mr-1.5 font-mono text-subtle-foreground">2</span>Enter the code it shows
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <Field
                    id="mfa-code"
                    label="6-digit code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={7}
                    className="w-36 [&_input]:font-mono [&_input]:tracking-[0.2em]"
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value);
                      setError(null);
                    }}
                    error={error ?? undefined}
                  />
                  <Button type="submit" loading={busy === 'verify'} className={error ? 'mb-6' : undefined}>
                    Turn on
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className={error ? 'mb-6' : undefined}
                    onClick={() => {
                      setSetup(null);
                      setCode('');
                      setError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </li>
          </ol>
        </div>
      )}
    </SettingRow>
  );
}

/** Passkeys: list (GET /auth/passkey/list) + register. No removal endpoint exists, so none is offered. */
export function PasskeysRow({
  passkeys,
  failed,
  onRetry,
  onChanged,
}: {
  passkeys: PasskeyList | null;
  failed: boolean;
  onRetry: () => void;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const count = passkeys?.count ?? 0;

  async function add() {
    setBusy(true);
    try {
      const options = await api.post<Parameters<typeof startRegistration>[0]['optionsJSON']>('/auth/passkey/register/options');
      const response = await startRegistration({ optionsJSON: options });
      await api.post('/auth/passkey/register', { response });
      toast({ tone: 'success', title: 'Passkey added', description: 'You can use it to sign in on this device.' });
      onChanged();
    } catch (e) {
      const cancelled = e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError');
      toast({
        tone: cancelled ? 'info' : 'error',
        title: cancelled ? 'No passkey was added' : 'Passkey setup did not finish',
        description: e instanceof ApiError ? e.message : cancelled ? 'The request was cancelled.' : 'This browser or device may not support passkeys.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingRow
      title="Passkeys"
      status={passkeys ? <OnOff on={count > 0} onLabel={`${count} added`} offLabel="None" /> : undefined}
      description="Sign in with Face ID, Touch ID, Windows Hello or a security key. There is no password to steal."
      actions={
        <Button variant="outline" size="sm" loading={busy} onClick={add}>
          {count > 0 ? 'Add another' : 'Add a passkey'}
        </Button>
      }
    >
      {failed ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-13 text-muted-foreground">
          <span aria-hidden className="text-[9px] text-critical">◆</span>
          We could not check which passkeys you have.
          <Button variant="link" onClick={onRetry}>
            Retry
          </Button>
        </p>
      ) : !passkeys ? (
        <Skeleton className="mt-3 h-9 w-full" />
      ) : count > 0 ? (
        <ul className="mt-3 divide-y divide-border rounded-md border border-border">
          {passkeys.credentials.map((c, i) => (
            <li key={c.id} className="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-13">
              <span className="flex min-w-0 items-center gap-2 text-foreground">
                <KeyGlyph />
                Passkey {i + 1}
                <span className="truncate font-mono text-xs text-subtle-foreground" title={c.id}>
                  {c.id.slice(0, 8)}…
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                Added <span className="font-mono tabular-nums">{dateFmt(c.createdAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </SettingRow>
  );
}

function KeyGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden className="shrink-0 text-muted-foreground">
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M17 6l3 3M14 9l2 2" strokeLinecap="round" />
    </svg>
  );
}
