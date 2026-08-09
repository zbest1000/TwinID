'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AuthShell } from '../../components/auth-shell';
import { Button } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { Alert } from '../../components/ui/alert';
import { api, ApiError, type CurrentUser } from '../../lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  async function login(creds: { email: string; password: string; totp?: string }) {
    await api.post<CurrentUser>('/auth/login', creds);
    router.push('/app');
  }

  async function onDemo() {
    setFormError(null);
    setDemoLoading(true);
    try {
      await login({ email: 'demo@twinid.app', password: 'TwinID-demo-2026' });
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? `${err.message} (run \`pnpm --filter @twinid/api seed:demo\` to create the demo account)`
          : 'Could not sign in to the demo account.',
      );
      setDemoLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setLoading(true);
    try {
      await login({ email, password, totp: mfaRequired ? totp : undefined });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'mfa_required') {
        setMfaRequired(true);
        setFormError('Enter the 6-digit code from your authenticator app.');
      } else if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('Something went wrong. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      description="Welcome back."
      footer={
        <>
          New to TwinID?{' '}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {formError && <Alert tone={mfaRequired ? 'info' : 'error'}>{formError}</Alert>}
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={mfaRequired}
        />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={mfaRequired}
        />
        {mfaRequired && (
          <Field
            id="totp"
            label="Authentication code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={totp}
            onChange={(e) => setTotp(e.target.value)}
            hint="6-digit code from your authenticator app."
          />
        )}
        <Button type="submit" className="w-full" loading={loading}>
          {mfaRequired ? 'Verify and sign in' : 'Sign in'}
        </Button>
        <p className="text-center text-sm">
          <Link href="/reset-password" className="text-muted-foreground hover:text-foreground">
            Forgot your password?
          </Link>
        </p>
      </form>

      {!mfaRequired && (
        <div className="mt-5">
          <div className="relative mb-4 text-center">
            <span className="relative z-10 bg-card px-3 text-xs uppercase tracking-wide text-muted-foreground">
              or explore first
            </span>
            <span className="absolute left-0 top-1/2 h-px w-full bg-border" />
          </div>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            loading={demoLoading}
            onClick={onDemo}
          >
            Take a tour with the demo account
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            A pre-filled profile so you can look around — no signup needed.
          </p>
        </div>
      )}
    </AuthShell>
  );
}
