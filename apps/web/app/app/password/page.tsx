'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { ApiError, pwnedApi } from '../../../lib/api';
import { Alert, Button, Card, Input, PageHeader, buttonClasses } from '../../../components/ui';
import { VerifyGate } from '../alerts/_components/verify-gate';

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

const STEPS = [
  { title: 'Hashed here', body: 'Your browser turns the password into a SHA-1 hash. The password itself never leaves this page.' },
  { title: 'Five characters sent', body: 'Only the first 5 characters of the hash are sent. Hundreds of different passwords share them.' },
  { title: 'Matched here', body: 'We get back every breached hash that starts with those 5 characters, and your browser looks for a match.' },
];

interface Outcome {
  count: number;
  prefix: string;
  candidates: number;
}

export default function PasswordCheckupPage() {
  const { user } = useAuth();
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Never keep the password around: wipe the field when leaving the page.
  useEffect(() => {
    const el = inputRef.current;
    return () => {
      if (el) el.value = '';
    };
  }, []);

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Password checkup" description="Check whether a password appears in known breach data." />
        <VerifyGate feature="the password checkup" reason="The checkup is a security tool, so it needs a confirmed account." />
      </div>
    );
  }

  async function onCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    setLoading(true);
    setOutcome(null);
    try {
      const hash = await sha1Upper(password);
      const prefix = hash.slice(0, 5);
      const { results } = await pwnedApi.checkRange(prefix);
      const candidates = results.split(/\r?\n/).filter((l) => l.includes(':') && !/:\s*0\s*$/.test(l)).length;
      setOutcome({ count: countForSuffix(results, hash.slice(5)), prefix, candidates });
      // Done with it: clear the field so the password does not sit on screen.
      setPassword('');
      setReveal(false);
    } catch (err) {
      const unreachable = !(err instanceof ApiError) || err.code === 'internal_error' || err.code === 'network_error';
      setError(
        unreachable
          ? 'We could not reach the breach-data service, so there is no result. Your password was not sent; only the 5-character prefix was. Try again later.'
          : err.message,
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Password checkup"
        description="Check whether a password appears in known breach data, without sending the password anywhere."
      />

      <section aria-labelledby="privacy-title" className="rounded-lg border border-border bg-surface-1 px-4 py-4 sm:px-5">
        <h2 id="privacy-title" className="text-sm font-semibold text-foreground">
          How your password stays private
        </h2>
        <ol className="mt-3 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span
                aria-hidden
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border font-mono text-xs tabular-nums text-muted-foreground"
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-13 font-medium text-foreground">{s.title}</p>
                <p className="mt-0.5 text-13 text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 border-t border-border pt-3 text-xs text-subtle-foreground">
          Nothing is stored or logged. The breach data comes from Have I Been Pwned&apos;s Pwned Passwords, using
          k-anonymity.
        </p>
      </section>

      <Card className="p-4 sm:p-5">
        <form onSubmit={onCheck} className="flex flex-wrap items-end gap-3" autoComplete="off">
          <div className="min-w-0 flex-1 basis-64 space-y-1.5">
            <label htmlFor="pw-check" className="block text-13 font-medium text-foreground">
              Password to check
            </label>
            <div className="relative">
              <Input
                ref={inputRef}
                id="pw-check"
                name="pw-check"
                type={reveal ? 'text' : 'password'}
                placeholder="Type or paste a password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (outcome) setOutcome(null);
                }}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore
                data-lpignore="true"
                className="pr-16"
              />
              <span className="absolute inset-y-0 right-1.5 flex items-center">
                <button
                  type="button"
                  onClick={() => setReveal((v) => !v)}
                  aria-pressed={reveal}
                  aria-controls="pw-check"
                  aria-label={reveal ? 'Hide password' : 'Show password'}
                  className="hit-44 rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {reveal ? 'Hide' : 'Show'}
                </button>
              </span>
            </div>
          </div>
          <Button type="submit" loading={loading} disabled={!password || loading}>
            Check password
          </Button>
        </form>

        {error && (
          <Alert tone="error" className="mt-4">
            {error}
          </Alert>
        )}

        {outcome && (
          <div aria-live="polite" className="mt-4 space-y-3">
            {outcome.count > 0 ? (
              <Alert tone="warning" title="Found in breach data" label="Password found in breach data">
                This password appears{' '}
                <span className="font-mono font-semibold tabular-nums text-foreground">{outcome.count.toLocaleString()}</span>{' '}
                {outcome.count === 1 ? 'time' : 'times'} in known breach data. That counts how often it shows up in leaked
                password lists, not the number of breaches.
              </Alert>
            ) : (
              <Alert tone="success" title="Not found in known breach data">
                This password does not appear in the breach data we check. That does not make it safe: it only means it
                has not shown up in a public leak.
              </Alert>
            )}

            <div className="rounded-md border border-border px-3.5 py-3">
              <p className="text-13 font-medium text-foreground">What to do</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-13 text-muted-foreground">
                {outcome.count > 0 ? (
                  <>
                    <li>
                      Stop using it, however strong it looks. Leaked passwords are the first ones attackers try.
                    </li>
                    <li>Change it everywhere you use it, starting with your email and bank accounts.</li>
                  </>
                ) : (
                  <li>Use it on one site only. Reusing a password is what turns one leak into many.</li>
                )}
                <li>Let a password manager create a different password for every site.</li>
                <li>
                  Turn on two-factor sign-in where you can, starting with your{' '}
                  <Link href="/app/security" className="font-medium text-primary hover:underline">
                    TwinID account
                  </Link>
                  .
                </li>
              </ul>
            </div>

            <p className="text-xs text-subtle-foreground">
              Sent: only the hash prefix <span className="font-mono text-muted-foreground">{outcome.prefix}</span>, which
              matched <span className="font-mono tabular-nums">{outcome.candidates.toLocaleString()}</span> breached hashes.
              We cleared the field.
            </p>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-13 text-muted-foreground">
        <span>Want to know where your email is registered?</span>
        <Link href="/app/email-accounts" className={buttonClasses('link')}>
          Check email accounts
        </Link>
      </div>
    </div>
  );
}
