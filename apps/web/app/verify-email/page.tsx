'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthShell } from '../../components/auth-shell';
import { Button, buttonClasses } from '../../components/ui/button';
import { Alert } from '../../components/ui/alert';
import { Skeleton } from '../../components/ui/skeleton';
import { api, authApi, ApiError, type CurrentUser } from '../../lib/api';

type State =
  | { kind: 'pending' }
  | { kind: 'ok' }
  | { kind: 'missing' }
  | { kind: 'expired'; message: string }
  | { kind: 'failed'; message: string };

// A verification token works once. Share one request per token so React's
// development double-effect (or a remount) cannot spend it twice.
const inflight = new Map<string, Promise<unknown>>();
function verifyOnce(token: string) {
  let p = inflight.get(token);
  if (!p) {
    p = api.post('/auth/email/verify', { token });
    inflight.set(token, p);
  }
  return p;
}

function ResendBlock() {
  const [me, setMe] = useState<CurrentUser | null | 'unknown'>('unknown');
  const [send, setSend] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<CurrentUser>('/auth/me')
      .then((u) => setMe(u ?? null))
      .catch(() => setMe(null));
  }, []);

  async function resend() {
    setSend('sending');
    setMessage(null);
    try {
      await authApi.resendVerification();
      setSend('sent');
    } catch (e) {
      setSend('failed');
      setMessage(
        e instanceof ApiError && e.code !== 'not_found' && e.code !== 'request_failed'
          ? e.message
          : 'We could not send a new link just now. Try again in a few minutes.',
      );
    }
  }

  if (me === 'unknown') return <Skeleton className="h-10 w-full" />;

  if (!me) {
    return (
      <div className="space-y-3">
        <p className="text-13 text-muted-foreground">
          Sign in and we will offer to send a fresh link to your email.
        </p>
        <Link href="/login" className={buttonClasses('primary', 'lg', 'w-full')}>
          Sign in
        </Link>
      </div>
    );
  }

  if (me.emailVerified) {
    return (
      <div className="space-y-3">
        <Alert tone="success" title="Your email is already confirmed">
          {me.email} is verified, so there is nothing more to do here.
        </Alert>
        <Link href="/app" className={buttonClasses('primary', 'lg', 'w-full')}>
          Go to your overview
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {send === 'sent' && (
        <Alert tone="success" title="New link sent">
          Check {me.email}. Only the newest link works.
        </Alert>
      )}
      {send === 'failed' && message && <Alert tone="error">{message}</Alert>}
      <Button size="lg" className="w-full" loading={send === 'sending'} onClick={resend}>
        {send === 'sent' ? 'Send another link' : `Send a new link to ${me.email}`}
      </Button>
    </div>
  );
}

function VerifyEmailInner() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<State>({ kind: 'pending' });

  useEffect(() => {
    if (!token) {
      setState({ kind: 'missing' });
      return;
    }
    let live = true;
    verifyOnce(token)
      .then(() => live && setState({ kind: 'ok' }))
      .catch((err) => {
        if (!live) return;
        const message = err instanceof ApiError ? err.message : 'We could not check this link.';
        setState(
          err instanceof ApiError && /invalid|expired/i.test(err.message)
            ? { kind: 'expired', message }
            : { kind: 'failed', message },
        );
      });
    return () => {
      live = false;
    };
  }, [token]);

  const title =
    state.kind === 'ok'
      ? 'Email confirmed'
      : state.kind === 'pending'
        ? 'Confirming your email'
        : 'We could not confirm your email';

  return (
    <AuthShell
      title={title}
      description={
        state.kind === 'ok'
          ? 'Thanks. You can now choose what to scan and run your first search.'
          : state.kind === 'pending'
            ? 'This takes a second.'
            : undefined
      }
      footer={
        <>
          Need help?{' '}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </>
      }
    >
      {state.kind === 'pending' && (
        <div className="space-y-3" role="status" aria-live="polite">
          <span className="sr-only">Confirming your email address…</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}

      {state.kind === 'ok' && (
        <div className="space-y-4">
          <Alert tone="success" title="Your account is ready">
            Next, add the details you want us to look for and turn on the kinds of search you are
            comfortable with. Nothing runs until you do.
          </Alert>
          <Link href="/app" className={buttonClasses('primary', 'lg', 'w-full')}>
            Continue to TwinID
          </Link>
        </div>
      )}

      {state.kind === 'missing' && (
        <div className="space-y-4">
          <Alert tone="error" title="This link is incomplete">
            The address is missing its confirmation code. Open the link straight from the email, or
            copy the whole address into your browser.
          </Alert>
          <ResendBlock />
        </div>
      )}

      {state.kind === 'expired' && (
        <div className="space-y-4">
          <Alert tone="error" title="This link has expired or was already used">
            Confirmation links work once and expire after a while. Ask for a new one below.
          </Alert>
          <ResendBlock />
        </div>
      )}

      {state.kind === 'failed' && (
        <div className="space-y-4">
          <Alert
            tone="error"
            title="Something went wrong"
            action={
              <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                Try again
              </Button>
            }
          >
            {state.message}
          </Alert>
          <ResendBlock />
        </div>
      )}
    </AuthShell>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailInner />
    </Suspense>
  );
}
