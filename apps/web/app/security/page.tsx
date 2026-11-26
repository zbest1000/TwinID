import type { Metadata } from 'next';
import { Bullets, DocLink, Em, LegalPage, LegalSection } from '../../components/legal-page';

export const metadata: Metadata = {
  title: 'Security and data handling — TwinID',
  description: 'How TwinID protects your details, what it sends to other services, and how to report a security problem.',
};

/* Plain-language summary of the controls in SECURITY.md that are enforced in code. */
export default function SecurityInfoPage() {
  return (
    <LegalPage
      title="Security and data handling"
      updated={<>Last updated [Effective date]</>}
      summary={[
        'Your most sensitive details are encrypted in our database, and passwords are stored only as strong one-way hashes.',
        'Sign-in supports two-step codes and passkeys; you can see and end your sessions.',
        'Staff cannot see your details without a recorded reason, and you are told when it happens.',
        'Every sensitive action goes into a tamper-evident log.',
        'We never collect Social Security numbers and never do face recognition.',
      ]}
    >
      <LegalSection id="stored" title="1. How your details are stored">
        <Bullets
          items={[
            <>
              <Em>Encrypted fields.</Em> Phone numbers, date of birth, the street line of property addresses, the text of an
              uploaded résumé and two-step sign-in secrets are encrypted with AES-256-GCM before they are written to the
              database, and decrypted only when needed.
            </>,
            <>
              <Em>Passwords</Em> are stored only as Argon2id hashes. Sign-in links and reset tokens are stored only as hashes,
              so a copy of the database cannot be used to sign in.
            </>,
            <>
              <Em>Your details stay out of logs.</Em> Security log entries hold record IDs instead of your name, email
              address, phone number or street address. Property street lines are never written to logs or to the security log, and
              where an address is shown in a summary, the house number is hidden.
            </>,
            <>
              <Em>Evidence fingerprints.</Em> Each before and after page capture is stored with a SHA-256 fingerprint, so you
              can tell it has not been changed.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="signin" title="2. Signing in">
        <Bullets
          items={[
            'Two-step sign-in with an authenticator app, and passkeys. Each two-step code works only once.',
            'Sessions are stored on our servers and can be ended at any time from Security. Signing out ends the session straight away.',
            'The sign-in cookie cannot be read by page scripts, is limited to our site, and is sent only over secure connections in production.',
            'Sign-in, two-step and password-reset attempts are rate-limited to slow down guessing.',
          ]}
        />
      </LegalSection>

      <LegalSection id="access" title="3. Who can see your data">
        <Bullets
          items={[
            'Only you can see your details, findings and requests.',
            'Support staff have no access to your personal details. An administrator can open them only by recording a reason; that access goes into the security log and you get an alert in the app.',
            'Every sensitive action, including sign-ins, changes to your details or consent, scans, exports and staff access, is written to an append-only log in which each entry is sealed together with the one before it, so history cannot be quietly rewritten.',
          ]}
        />
      </LegalSection>

      <LegalSection id="searching" title="4. How searching works">
        <Bullets
          items={[
            <>
              <Em>Consent first.</Em> Each kind of search is off until you turn it on in What we scan, and the server checks
              your choice before every search.
            </>,
            <>
              <Em>Only you.</Em> Searches run only on the account owner’s own details. A phone number has to be on your
              profile, or confirmed as yours, before we check it.
            </>,
            <>
              <Em>What other services see.</Em> Search providers receive search terms built from your details; breach
              providers receive your email addresses. The password check sends only the first five characters of a hash made in
              your browser. See the <DocLink href="/privacy">Privacy Policy</DocLink> for the full list.
            </>,
            <>
              <Em>Careful fetching.</Em> When we open a public page to capture evidence or re-check a listing, we only fetch
              public web addresses, never follow redirects, and cap the size and time of each request.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="never" title="5. Lines we do not cross">
        <Bullets
          items={[
            'We never ask for, collect or store a Social Security number or any other government ID number.',
            'We do no face recognition and process no photos or biometric data. Résumé uploads are read as text only.',
            'We never ask for passwords or sign-in details for other sites, and never sign in anywhere as you.',
            'We never promise removal, and nothing is sent about a result until you approve it.',
            'We never sell your data.',
          ]}
        />
      </LegalSection>

      <LegalSection id="web" title="6. In your browser">
        <p>
          The TwinID website sends strict security headers on every page: a content security policy that blocks scripts and
          connections from other sites, protection against being framed by another site, and HTTPS-only transport.
        </p>
      </LegalSection>

      <LegalSection id="control" title="7. Your controls">
        <p>
          Download a copy of everything we hold about your account from Security, with a link for each stored file, turn
          each kind of search on or off, end sessions, and delete your account from Security. Deletion signs you out
          everywhere immediately and becomes permanent after 7 days, when your stored files are deleted along with your
          records.
        </p>
      </LegalSection>

      <LegalSection id="incident" title="8. If something goes wrong">
        <p>
          We keep an incident plan. If we learn of a breach affecting your personal information, we will contain it, work out
          what was affected, and notify you and the authorities as the law requires.
        </p>
      </LegalSection>

      <LegalSection id="report" title="9. Report a security problem">
        <p>
          If you think you have found a vulnerability, email [Security contact email] with the details and steps to reproduce
          it. We will acknowledge your report within 3 business days and will not take legal action against good-faith
          research that follows this policy. Please do not access or change other people’s data, and do not run automated
          scans that degrade the service.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
