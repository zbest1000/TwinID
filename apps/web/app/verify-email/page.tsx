'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthShell } from '../../components/auth-shell';
import { buttonClasses } from '../../components/ui/button';
import { Alert } from '../../components/ui/alert';
import { api, ApiError } from '../../lib/api';

function VerifyEmailInner() {
  const params = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState<'pending' | 'ok' | 'error'>('pending');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) {
      setState('error');
      setMessage('This link is missing its verification token.');
      return;
    }
    api
      .post('/auth/email/verify', { token })
      .then(() => setState('ok'))
      .catch((err) => {
        setState('error');
        setMessage(err instanceof ApiError ? err.message : 'Verification failed.');
      });
  }, [token]);

  return (
    <AuthShell title="Verify your email">
      {state === 'pending' && <Alert tone="info">Verifying your email…</Alert>}
      {state === 'ok' && (
        <div className="space-y-4">
          <Alert tone="success" title="Email verified">
            Your account is ready. You can build your profile and run your first scan.
          </Alert>
          <Link href="/app" className={buttonClasses('primary', 'md', 'w-full')}>
            Go to dashboard
          </Link>
        </div>
      )}
      {state === 'error' && (
        <div className="space-y-4">
          <Alert tone="error" title="We couldn’t verify this link">
            {message}
          </Alert>
          <Link href="/login" className={buttonClasses('outline', 'md', 'w-full')}>
            Back to sign in
          </Link>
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
