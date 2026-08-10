'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { ApiError, pwnedApi } from '../../../lib/api';
import { Button } from '../../../components/ui/button';
import { Field } from '../../../components/ui/field';
import { Alert } from '../../../components/ui/alert';
import { EmptyState } from '../../../components/ui/empty-state';
import { Card, CardContent } from '../../../components/ui/card';

/** SHA-1 the input in the browser (SubtleCrypto) → uppercase hex. Never sent anywhere. */
async function sha1Upper(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/** Match our hash suffix against the range response — in the browser, so the suffix stays local. */
function countForSuffix(rangeText: string, suffix: string): number {
  const target = suffix.toUpperCase();
  for (const line of rangeText.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    if (line.slice(0, idx).toUpperCase() === target) return Number(line.slice(idx + 1).trim()) || 0;
  }
  return 0;
}

export default function PasswordCheckupPage() {
  const { user } = useAuth();
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null); // null = not checked yet

  if (!user.emailVerified) {
    return (
      <EmptyState
        title="Verify your email first"
        description="The password checkup is a sensitive feature, so it needs a verified account."
      />
    );
  }

  async function onCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    setLoading(true);
    setCount(null);
    try {
      const hash = await sha1Upper(password);
      const { results } = await pwnedApi.checkRange(hash.slice(0, 5));
      setCount(countForSuffix(results, hash.slice(5)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Check failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function clear() {
    setPassword('');
    setCount(null);
    setError(null);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Password checkup</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Check whether a password has appeared in a known data breach.{' '}
          <span className="font-medium">Your password never leaves this browser</span> — we compute
          its hash here and send only a short, irreversible prefix (k-anonymity). Nothing is stored.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onCheck} className="flex flex-wrap items-end gap-3" autoComplete="off">
            <Field
              label="Password to check"
              id="pw-check"
              type="password"
              placeholder="Type or paste a password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              className="min-w-[18rem] flex-1"
            />
            <Button type="submit" loading={loading} disabled={!password}>
              Check password
            </Button>
            {(password || count !== null) && (
              <Button type="button" variant="secondary" onClick={clear} disabled={loading}>
                Clear
              </Button>
            )}
          </form>
          {error && (
            <div className="mt-3">
              <Alert tone="error">{error}</Alert>
            </div>
          )}
          {count !== null && count > 0 && (
            <div className="mt-3">
              <Alert tone="error" label="Compromised password">
                This password has appeared in{' '}
                <span className="font-semibold">{count.toLocaleString()}</span> known breaches. Don&apos;t
                use it anywhere — if you already do, change it and turn on{' '}
                <Link href="/app/security" className="underline">
                  two-factor authentication
                </Link>
                .
              </Alert>
            </div>
          )}
          {count === 0 && (
            <div className="mt-3">
              <Alert tone="success">
                Good news — this password wasn&apos;t found in any known breach. That isn&apos;t proof
                it&apos;s strong, but it hasn&apos;t leaked publicly.
              </Alert>
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-muted-foreground text-xs">
        Powered by Have I Been Pwned&apos;s Pwned Passwords range API using k-anonymity. We only ever
        transmit the first 5 characters of your password&apos;s SHA-1 hash, which matches hundreds of
        candidate hashes and can&apos;t be reversed.
      </p>
    </div>
  );
}
