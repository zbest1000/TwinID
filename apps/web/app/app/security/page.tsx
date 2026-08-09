'use client';

import { useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Field } from '../../../components/ui/field';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { cn } from '../../../lib/utils';

export default function SecurityPage() {
  const { user } = useAuth();
  const [passkeyActive, setPasskeyActive] = useState(false);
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
        <PasskeyCard onActive={() => setPasskeyActive(true)} />
      </div>

      <AccountSecurityCard
        email={user.email}
        emailVerified={user.emailVerified}
        mfaEnabled={user.mfaEnabled}
        passkeyActive={passkeyActive}
      />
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
          <>
            <Alert tone="success">Two-factor authentication is on for your account.</Alert>
            <Button variant="outline" size="sm" disabled>
              Manage
            </Button>
          </>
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

function PasskeyCard({ onActive }: { onActive: () => void }) {
  const [status, setStatus] = useState<'idle' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const active = status === 'ok';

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
      onActive();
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
          <StatusChip active={active} />
        </div>
        <CardDescription>
          Sign in with Face ID, Touch ID, Windows Hello, or a security key — no password to phish.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {active && <Alert tone="success">{message}</Alert>}
        {status === 'error' && <Alert tone="error">{message}</Alert>}
        {active ? (
          <div className="flex items-center gap-2">
            <Button onClick={addPasskey} loading={busy} variant="outline" size="sm">
              Add another
            </Button>
            <Button variant="ghost" size="sm" disabled>
              Remove
            </Button>
          </div>
        ) : (
          <Button onClick={addPasskey} loading={busy} variant="outline">
            Add a passkey
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Secondary panel that fills the canvas: a dense at-a-glance summary of the account's
 * security posture plus a recovery-codes section. No sessions endpoint exists yet, so
 * recovery codes render as a tasteful EmptyState until a factor is configured.
 */
function AccountSecurityCard({
  email,
  emailVerified,
  mfaEnabled,
  passkeyActive,
}: {
  email: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  passkeyActive: boolean;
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
      value: passkeyActive ? 'Active' : 'Off',
      tone: passkeyActive ? 'success' : 'neutral',
    },
    {
      label: 'Recovery codes',
      value: 'Not generated',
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
          {hasFactor ? (
            <Alert tone="info">
              Generate a set of recovery codes and store them somewhere safe — each can be used once.
              <span className="mt-2 block">
                <button
                  type="button"
                  disabled
                  className={cn(buttonClasses('outline', 'sm'), 'opacity-50')}
                >
                  Generate recovery codes
                </button>
              </span>
            </Alert>
          ) : (
            <EmptyState
              title="No recovery codes yet"
              description="Turn on the authenticator app or a passkey above, then generate recovery codes as a backup."
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
