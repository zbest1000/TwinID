'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { AuthShell, fieldErrors } from '../../components/auth-shell';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { Alert } from '../../components/ui/alert';
import { accountApi, api, ApiError, type CurrentUser } from '../../lib/api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Notice = { tone: 'error' | 'info'; title?: string; text: string };

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<null | 'password' | 'passkey' | 'demo'>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const totpRef = useRef<HTMLInputElement>(null);
  // Set when the password was right but the account is scheduled for deletion.
  const [pendingDeletion, setPendingDeletion] = useState<{ purgeAt: string; mfa: boolean } | null>(null);
  const [cancelTotp, setCancelTotp] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  async function login(creds: { email: string; password: string; totp?: string }) {
    await api.post<CurrentUser>('/auth/login', creds);
    router.push('/app');
  }

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!mfaRequired) {
      if (!email.trim()) next.email = 'Enter your email address.';
      else if (!EMAIL_RE.test(email.trim())) next.email = 'Enter an email address like name@example.com.';
      if (!password) next.password = 'Enter your password.';
    } else if (!/^\d{6}$/.test(totp.trim())) {
      next.totp = 'Enter the 6-digit code from your authenticator app.';
    }
    return next;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const v = validate();
    setErrors(v);
    if (Object.keys(v).length > 0) {
      setNotice({
        tone: 'error',
        text: mfaRequired
          ? 'Enter your 6-digit authentication code to continue.'
          : v.email && v.password
            ? 'Enter your email and password to sign in.'
            : 'Check the highlighted field and try again.',
      });
      (v.email ? emailRef : v.password ? passwordRef : totpRef).current?.focus();
      return;
    }
    setBusy('password');
    try {
      await login({ email: email.trim(), password, totp: mfaRequired ? totp.trim() : undefined });
    } catch (err) {
      setBusy(null);
      if (err instanceof ApiError && err.code === 'deletion_scheduled') {
        const d = (err.details ?? {}) as { purgeAt?: string; mfaRequired?: boolean };
        setPendingDeletion({ purgeAt: d.purgeAt ?? '', mfa: d.mfaRequired === true });
        setMfaRequired(false);
        setNotice(null);
      } else if (err instanceof ApiError && err.code === 'mfa_required') {
        setMfaRequired(true);
        setNotice({ tone: 'info', text: 'Your password is correct. Now enter the code from your authenticator app.' });
        setTimeout(() => totpRef.current?.focus(), 0);
      } else if (err instanceof ApiError) {
        const fe = fieldErrors(err.details);
        setErrors(fe);
        setNotice({ tone: 'error', text: Object.keys(fe).length ? 'Check the highlighted field and try again.' : err.message });
      } else {
        setNotice({ tone: 'error', text: 'We could not reach TwinID. Check your connection and try again.' });
      }
    }
  }

  async function onPasskey() {
    setNotice(null);
    setErrors({});
    if (!browserSupportsWebAuthn()) {
      setNotice({ tone: 'error', text: 'This browser does not support passkeys. Sign in with your email and password instead.' });
      return;
    }
    setBusy('passkey');
    try {
      const options = await api.post<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
        '/auth/passkey/authenticate/options',
        EMAIL_RE.test(email.trim()) ? { email: email.trim() } : {},
      );
      const response = await startAuthentication({ optionsJSON: options });
      await api.post('/auth/passkey/authenticate', { response });
      router.push('/app');
    } catch (err) {
      setBusy(null);
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        setNotice({ tone: 'info', text: 'Passkey sign-in was cancelled. You can try again or use your password.' });
      } else if (err instanceof ApiError) {
        setNotice({ tone: 'error', title: 'Passkey not accepted', text: err.message });
      } else {
        setNotice({
          tone: 'error',
          title: 'Passkey sign-in did not work',
          text: 'No passkey for TwinID was found on this device, or it could not be used. Sign in with your password, then add a passkey from Security.',
        });
      }
    }
  }

  async function onDemo() {
    setNotice(null);
    setErrors({});
    setBusy('demo');
    try {
      await login({ email: 'demo@twinid.app', password: 'TwinID-demo-2026' });
    } catch (err) {
      setBusy(null);
      setNotice({
        tone: 'error',
        title: 'The demo account is not available',
        text:
          err instanceof ApiError
            ? `${err.message} (run \`pnpm --filter @twinid/api seed:demo\` to create it).`
            : 'We could not sign in to the demo account. Try again in a moment.',
      });
    }
  }

  function useDifferentAccount() {
    setMfaRequired(false);
    setTotp('');
    setPassword('');
    setErrors({});
    setNotice(null);
    setTimeout(() => emailRef.current?.focus(), 0);
  }

  async function onCancelDeletion(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingDeletion) return;
    if (pendingDeletion.mfa && !/^\d{6}$/.test(cancelTotp.trim())) {
      setCancelError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setCancelError(null);
    setCancelling(true);
    try {
      await accountApi.cancelDeletion({
        email: email.trim(),
        password,
        totp: pendingDeletion.mfa ? cancelTotp.trim() : undefined,
      });
    } catch (err) {
      setCancelling(false);
      setCancelError(err instanceof ApiError ? err.message : 'We could not reach TwinID. Check your connection and try again.');
      return;
    }
    const mfa = pendingDeletion.mfa;
    setPendingDeletion(null);
    setCancelTotp('');
    setCancelling(false);
    if (!mfa) {
      setBusy('password');
      try {
        await login({ email: email.trim(), password });
        return;
      } catch {
        setBusy(null);
      }
      setNotice({ tone: 'info', title: 'Deletion cancelled', text: 'Your account is active again. Sign in to continue.' });
    } else {
      // That code was used to cancel; codes are single-use, so sign in with the next one.
      setMfaRequired(true);
      setTotp('');
      setNotice({
        tone: 'info',
        title: 'Deletion cancelled',
        text: 'Your account is active again. Enter the next code from your authenticator app to sign in.',
      });
      setTimeout(() => totpRef.current?.focus(), 0);
    }
  }

  const anyBusy = busy !== null;

  if (pendingDeletion) {
    const when = pendingDeletion.purgeAt
      ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(pendingDeletion.purgeAt))
      : null;
    return (
      <AuthShell title="Your account is scheduled for deletion" description={`Signing in as ${email.trim()}.`}>
        <form onSubmit={onCancelDeletion} className="space-y-4" noValidate aria-label="Cancel account deletion">
          <Alert tone="warning" title="Deletion is scheduled">
            {when ? (
              <>
                We will permanently delete this account and its stored files on{' '}
                <span className="font-mono font-medium text-foreground">{when}</span>.
              </>
            ) : (
              'We will permanently delete this account and its stored files when the grace period ends.'
            )}{' '}
            Cancel the deletion to keep everything as it is and sign in.
          </Alert>
          {cancelError && <Alert tone="error">{cancelError}</Alert>}
          {pendingDeletion.mfa && (
            <Field
              id="cancel-totp"
              label="Authentication code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={cancelTotp}
              onChange={(e) => setCancelTotp(e.target.value.replace(/\D/g, ''))}
              hint="The 6-digit code in your authenticator app."
              className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
            />
          )}
          <Button type="submit" size="lg" className="w-full" loading={cancelling}>
            Cancel deletion and sign in
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => {
              setPendingDeletion(null);
              setPassword('');
              setCancelError(null);
            }}
          >
            Keep the deletion scheduled
          </Button>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={mfaRequired ? 'Two-step verification' : 'Sign in'}
      description={mfaRequired ? `Signing in as ${email.trim()}.` : 'Welcome back. Pick up where you left off.'}
      footer={
        <>
          New to TwinID?{' '}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate aria-label="Sign in">
        {notice && (
          <Alert tone={notice.tone} title={notice.title}>
            {notice.text}
          </Alert>
        )}

        {!mfaRequired ? (
          <>
            <Field
              ref={emailRef}
              id="email"
              label="Email"
              type="email"
              autoComplete="username webauthn"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errors.email) setErrors((x) => ({ ...x, email: '' }));
              }}
              error={errors.email || undefined}
            />
            <div className="space-y-1.5">
              <Field
                ref={passwordRef}
                id="password"
                label="Password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errors.password) setErrors((x) => ({ ...x, password: '' }));
                }}
                error={errors.password || undefined}
              />
              <p className="text-right text-xs">
                <Link href="/reset-password" className="text-muted-foreground hover:text-foreground">
                  Forgot your password?
                </Link>
              </p>
            </div>
          </>
        ) : (
          <Field
            ref={totpRef}
            id="totp"
            label="Authentication code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            value={totp}
            onChange={(e) => {
              setTotp(e.target.value.replace(/\D/g, ''));
              if (errors.totp) setErrors((x) => ({ ...x, totp: '' }));
            }}
            hint="The 6-digit code in your authenticator app. It changes every 30 seconds."
            error={errors.totp || undefined}
            className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
          />
        )}

        <Button type="submit" size="lg" className="w-full" loading={busy === 'password'} disabled={anyBusy && busy !== 'password'}>
          {mfaRequired ? 'Verify and sign in' : 'Sign in'}
        </Button>

        {mfaRequired && (
          <Button type="button" variant="ghost" className="w-full" onClick={useDifferentAccount}>
            Use a different account
          </Button>
        )}
      </form>

      {!mfaRequired && (
        <>
          <div className="relative my-5 flex items-center gap-3" aria-hidden>
            <span className="h-px flex-1 bg-border" />
            <span className="text-xs text-subtle-foreground">or</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            loading={busy === 'passkey'}
            disabled={anyBusy && busy !== 'passkey'}
            onClick={onPasskey}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="9" cy="8" r="4" />
              <path d="M2.5 20a6.5 6.5 0 0 1 10.3-5.3" />
              <circle cx="17.5" cy="14.5" r="2.5" />
              <path d="M17.5 17v4.5M17.5 19.5h2" />
            </svg>
            Sign in with a passkey
          </Button>

          <div className="mt-6 rounded-lg border border-border bg-surface-1 p-4">
            <p className="text-sm font-medium text-foreground">Just looking?</p>
            <p className="mt-0.5 text-13 text-muted-foreground">
              Explore a pre-filled account for a fictional person. Nothing you do there affects anyone real.
            </p>
            <Button
              type="button"
              variant="secondary"
              className="mt-3 w-full"
              loading={busy === 'demo'}
              disabled={anyBusy && busy !== 'demo'}
              onClick={onDemo}
            >
              Take a tour with the demo account
            </Button>
          </div>
        </>
      )}
    </AuthShell>
  );
}
