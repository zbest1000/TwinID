'use client';

import { Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthShell, fieldErrors } from '../../components/auth-shell';
import { Button, buttonClasses } from '../../components/ui/button';
import { Field } from '../../components/ui/field';
import { Alert } from '../../components/ui/alert';
import { api, ApiError } from '../../lib/api';
import { PasswordRequirements, passwordProblem } from '../_components/password-requirements';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function RequestReset() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [throttled, setThrottled] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  async function send(to: string) {
    setLoading(true);
    setThrottled(null);
    try {
      await api.post('/auth/password/reset/request', { email: to });
      setSentTo(to);
    } catch (err) {
      // We never reveal whether an account exists, so most failures still show the
      // same confirmation. Only rate limiting is worth saying out loud.
      if (err instanceof ApiError && (err.code === 'rate_limited' || err.code === 'too_many_requests')) {
        setThrottled(err.message);
      } else {
        setSentTo(to);
      }
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const to = email.trim();
    if (!to) setError('Enter the email address you signed up with.');
    else if (!EMAIL_RE.test(to)) setError('Enter an email address like name@example.com.');
    else {
      setError(null);
      await send(to);
      return;
    }
    emailRef.current?.focus();
  }

  if (sentTo) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Check your email">
          If an account exists for <span className="font-medium text-foreground">{sentTo}</span>, we
          have sent a link to set a new password. It works once and expires in 1 hour.
        </Alert>
        {throttled && <Alert tone="error">{throttled}</Alert>}
        <p className="text-13 text-muted-foreground">
          Nothing after a few minutes? Check spam, or make sure you used the address you signed up with.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" loading={loading} onClick={() => void send(sentTo)}>
            Send the link again
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setSentTo(null);
              setTimeout(() => emailRef.current?.focus(), 0);
            }}
          >
            Use a different email
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate aria-label="Request a reset link">
      {(error || throttled) && <Alert tone="error">{throttled ?? 'Check the email address and try again.'}</Alert>}
      <Field
        ref={emailRef}
        id="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          if (error) setError(null);
        }}
        error={error ?? undefined}
      />
      <Button type="submit" size="lg" className="w-full" loading={loading}>
        Send reset link
      </Button>
    </form>
  );
}

function ConfirmReset({ token }: { token: string }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const pw = passwordProblem(password);
    if (pw) {
      setErrors({ password: pw });
      setFormError('Choose a password that meets the requirement below.');
      passwordRef.current?.focus();
      return;
    }
    setErrors({});
    setLoading(true);
    try {
      await api.post('/auth/password/reset', { token, password });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = fieldErrors(err.details);
        if (Object.keys(fe).length) {
          setErrors(fe);
          setFormError('Check the highlighted field and try again.');
        } else if (/invalid|expired/i.test(err.message)) {
          setExpired(true);
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('We could not reach TwinID. Check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Password updated">
          Sign in with your new password. For your safety we signed out every other session.
        </Alert>
        <Link href="/login" className={buttonClasses('primary', 'lg', 'w-full')}>
          Go to sign in
        </Link>
      </div>
    );
  }

  if (expired) {
    return (
      <div className="space-y-4">
        <Alert tone="error" title="This link has expired or was already used">
          Reset links work once and last 1 hour. Ask for a new one and use the most recent email.
        </Alert>
        <Button size="lg" className="w-full" onClick={() => router.replace('/reset-password')}>
          Send a new link
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate aria-label="Set a new password">
      {formError && <Alert tone="error">{formError}</Alert>}
      <div className="space-y-2">
        <Field
          ref={passwordRef}
          id="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password) setErrors({});
          }}
          aria-describedby={errors.password ? 'password-error password-reqs' : 'password-reqs'}
          error={errors.password || undefined}
        />
        <PasswordRequirements id="password-reqs" password={password} />
      </div>
      <Button type="submit" size="lg" className="w-full" loading={loading}>
        Update password
      </Button>
      <p className="text-xs text-subtle-foreground">Updating it signs you out on every other device.</p>
    </form>
  );
}

function ResetInner() {
  const token = useSearchParams().get('token');
  return (
    <AuthShell
      title={token ? 'Set a new password' : 'Reset your password'}
      description={
        token
          ? 'Choose a new password for your TwinID account.'
          : 'Enter the email you signed up with and we will send you a link to set a new password.'
      }
      footer={
        <>
          Remembered it?{' '}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </>
      }
    >
      {token ? <ConfirmReset key={token} token={token} /> : <RequestReset />}
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetInner />
    </Suspense>
  );
}
