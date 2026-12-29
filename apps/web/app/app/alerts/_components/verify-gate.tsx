import * as React from 'react';
import { EmptyState } from '../../../../components/ui/empty-state';

function MailGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The one email-verified gate for the account tools (alerts, reports, billing, phone,
 * email accounts, password). The shell already shows the "verify your email" banner
 * with the resend button above the page, so this only says what unlocks and why.
 * Shared by those six pages; a candidate for components/ui.
 */
export function VerifyGate({ feature, reason }: { feature: string; reason: string }) {
  return (
    <EmptyState
      icon={<MailGlyph />}
      title={`Confirm your email to use ${feature}`}
      description={
        <>
          {reason} Open the link we emailed you. You can resend it from the banner at the top of this page.
        </>
      }
    />
  );
}
