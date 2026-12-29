'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { api, type PasskeyList } from '../../../lib/api';
import { Card } from '../../../components/ui/card';
import { PageHeader } from '../../../components/ui/page-header';
import { ExportButton } from '../identity/_components/import-export';
import { DangerZone } from './_components/danger-zone';
import { SectionHeading, SettingRow } from './_components/rows';
import { AuthenticatorRow, EmailRow, PasskeysRow, PasswordRow } from './_components/sign-in';

/**
 * Security: sign-in methods, your data, and account deletion. Only what the API
 * supports is shown — there are no endpoints for listing sessions, turning off the
 * authenticator, removing a passkey or recovery codes, so none of those appear.
 */
export default function SecurityPage() {
  const { user } = useAuth();
  const [passkeys, setPasskeys] = useState<PasskeyList | null>(null);
  const [passkeysFailed, setPasskeysFailed] = useState(false);

  const loadPasskeys = useCallback(async () => {
    setPasskeysFailed(false);
    try {
      const res = await api.get<PasskeyList>('/auth/passkey/list');
      setPasskeys(res ?? { count: 0, credentials: [] });
    } catch {
      setPasskeys(null);
      setPasskeysFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const passkeyCount = passkeys?.count ?? 0;
  const factors = [user.mfaEnabled ? 'authenticator app' : null, passkeyCount > 0 ? `${passkeyCount} passkey${passkeyCount === 1 ? '' : 's'}` : null].filter(
    Boolean,
  ) as string[];
  const protectedOn = factors.length > 0;

  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title="Security" description="How you sign in, what you can take with you, and how to close your account." />

      <Card tone="raised" className="flex items-start gap-3 p-4">
        <ShieldGlyph on={protectedOn} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">
            {protectedOn ? 'Two-step sign-in is on' : 'Two-step sign-in is off'}
            <span className="sr-only">{protectedOn ? ' (protected)' : ' (not protected)'}</span>
          </p>
          <p className="mt-0.5 text-13 text-muted-foreground">
            {protectedOn
              ? `Signing in needs more than your password: ${factors.join(' and ')}.`
              : passkeysFailed
                ? 'No authenticator app is set up. We could not check your passkeys just now.'
                : 'Right now your password alone gets someone into your account. Set up an authenticator app or add a passkey below.'}
          </p>
        </div>
      </Card>

      <section aria-labelledby="sec-signin">
        <SectionHeading id="sec-signin" title="Sign-in" />
        <Card className="divide-y divide-border">
          <EmailRow email={user.email} verified={user.emailVerified} />
          <PasswordRow email={user.email} />
          <AuthenticatorRow enabled={user.mfaEnabled} />
          <PasskeysRow passkeys={passkeys} failed={passkeysFailed} onRetry={loadPasskeys} onChanged={loadPasskeys} />
        </Card>
      </section>

      <section aria-labelledby="sec-data">
        <SectionHeading id="sec-data" title="Your data" />
        <Card className="divide-y divide-border">
          <SettingRow
            title="Download your data"
            description="One JSON file with everything TwinID holds about your account: details, findings, requests and replies, evidence, alerts, scans, sessions and your security log. Stored files are listed with download links."
            actions={<ExportButton label="Download JSON" size="sm" />}
          />
          <SettingRow
            title="What we scan and search for"
            description={
              <>
                Change the sources in{' '}
                <Link href="/app/consent" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
                  What we scan
                </Link>{' '}
                and the details in{' '}
                <Link href="/app/identity" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
                  Your details
                </Link>
                .
              </>
            }
          />
        </Card>
      </section>

      <section aria-labelledby="sec-danger">
        <SectionHeading id="sec-danger" title="Danger zone" description="This affects your whole account." />
        <DangerZone email={user.email} mfaEnabled={user.mfaEnabled} />
      </section>
    </div>
  );
}

function ShieldGlyph({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-3 ${on ? 'text-resolved' : 'text-high'}`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" />
        {on ? <path d="M8.8 12.2l2.2 2.2 4.2-4.4" /> : <path d="M12 8v4.5M12 15.8v.2" />}
      </svg>
    </span>
  );
}
