import type { Metadata } from 'next';
import { Bullets, DocLink, Em, LegalPage, LegalSection, LegalSub } from '../../components/legal-page';

export const metadata: Metadata = {
  title: 'Privacy Policy — TwinID',
  description: 'What TwinID collects, why, who it is shared with, how long it is kept, and the choices you have.',
};

/*
 * Written from what the code does (see docs/LEGAL_REVIEW.md for the code reference behind
 * each statement and the placeholders to fill). Do not add a claim here that the code
 * does not back.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated={<>Effective [Effective date]</>}
      summary={[
        'TwinID helps you find where your own details show up online. To do that we keep the details you give us and the results we find, and we send search terms built from those details to the search and breach services we use.',
        'We never ask for or store your Social Security number or any other government ID number. We do no face recognition and process no biometric data.',
        'We do not sell your personal information, and we do not share it for advertising.',
        'Each kind of search is off until you turn it on. You can download a copy of your data, and delete your account yourself at any time.',
        'One cookie: the sign-in cookie that keeps you logged in. No advertising or third-party tracking cookies.',
      ]}
    >
      <LegalSection id="who" title="1. Who we are">
        <p>
          TwinID is operated by [Company legal name] (&ldquo;TwinID&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;). You can contact
          us about privacy at [Contact email] or by post at [Postal address].
        </p>
        <p>
          This policy covers the TwinID website and app. TwinID is offered only to residents of the United States who are
          18 or older.
        </p>
      </LegalSection>

      <LegalSection id="collect" title="2. What we collect and why">
        <LegalSub title="Account details">
          <p>
            Your email address, a hash of your password (we never store the password itself), an optional name to greet you
            by, your plan, and the settings you choose. If you turn on two-step sign-in we keep its secret encrypted; if you
            add a passkey we keep its public key. We use these to run your account, sign you in and keep it secure.
          </p>
          <p>
            When you sign up you confirm that you are 18 or older, and we record when you confirmed it. We do not ask for
            your date of birth for this.
          </p>
          <p>
            When you sign in we record the session with the IP address and browser it came from, so you can see and end your
            sessions and so we can protect your account.
          </p>
        </LegalSub>
        <LegalSub title="Details you add about yourself">
          <p>
            Your legal name and any other names or usernames, email addresses, phone numbers, cities you have lived in,
            employers, schools, businesses you run, properties you own or rent, and optionally your date of birth. You can
            also upload a résumé; we keep the file and extract its text only, never images or photos. We use these details to search for pages
            about you and to tell you apart from people with the same name.
          </p>
          <p>
            Phone numbers, your date of birth, the street line of property addresses and the text of an uploaded résumé are
            stored encrypted. Property city, state and ZIP code are stored unencrypted so searches can run.
          </p>
          <p>
            You should only add details about yourself. TwinID covers one person per account: you.
          </p>
        </LegalSub>
        <LegalSub title="What we find and what you do with it">
          <p>
            For each result we keep the page address, its title and the snippet of public text that matched, which of your
            details it matched, how sure we are it is you, a risk estimate, and your decisions (&ldquo;this is me&rdquo;,
            &ldquo;not me&rdquo;, and so on). For removal requests we keep the request we prepared, its status and deadlines,
            your notes, and evidence: copies of the public page before and after (with a fingerprint so you can tell they
            were not changed), any files you upload as proof, and the results of our re-checks. We also keep your exposure
            score history, alerts, monitoring settings and the steps you complete in protection plans.
          </p>
        </LegalSub>
        <LegalSub title="Your consent choices">
          <p>
            Each kind of search (web search, forum pages, blogs, data breaches, people-search sites, property records,
            business records) is off until you turn it on. We record each change so we can show what you allowed and when.
          </p>
        </LegalSub>
        <LegalSub title="Usage events">
          <p>
            We record a small set of product events, such as &ldquo;account created&rdquo;, &ldquo;scan started&rdquo; or
            &ldquo;first finding reviewed&rdquo;, with your account ID and a random ID your browser keeps, so we can see
            whether TwinID is working for people. When you open our home page we record one anonymous visit with that random
            ID and your browser type. We do not use third-party analytics or advertising tools.
          </p>
        </LegalSub>
        <LegalSub title="Security records">
          <p>
            Sensitive actions (sign-ins, changes to your details or consent, scans, exports, removal approvals, staff access,
            account deletion) are written to a tamper-evident log with the time, the IP address and browser they came from,
            and the IDs of what changed. It does not record the details themselves: no names, email addresses, phone numbers
            or street addresses. When a staff member opens your account, the reason they give is recorded as written. This
            log protects you and us against misuse.
          </p>
        </LegalSub>
        <LegalSub title="What we never collect">
          <Bullets
            items={[
              'Social Security numbers, or passport, driver’s licence or tax ID numbers. If a breach reported including government ID numbers, we tell you that from the breach’s description; we never see or store the number.',
              'Biometric data. We do no face recognition and never match photos of you or anyone else.',
              'Passwords or sign-in details for other websites. The password check sends only the first five characters of a scrambled (hashed) version of the password, computed in your browser; the password itself never reaches us.',
            ]}
          />
        </LegalSub>
      </LegalSection>

      <LegalSection id="cookies" title="3. Cookies and browser storage">
        <p>
          We set one cookie, <Em>twinid_session</Em>, when you sign in. It keeps you signed in for up to 14 days, cannot be
          read by page scripts, and is sent only over secure connections in production. Signing out ends it.
        </p>
        <p>
          Your browser also keeps a few things on your device for convenience: your light or dark theme choice, the random ID
          used for usage events, the state of a lookup you started so you can come back to it, and similar display settings.
          These stay in your browser; clearing your browser data removes them. We use no advertising or cross-site tracking
          cookies.
        </p>
      </LegalSection>

      <LegalSection id="sources" title="4. Services we use on your behalf, and what they receive">
        <p>To search for you we send search terms to outside services. They receive only what is needed for each search:</p>
        <Bullets
          items={[
            <>
              <Em>Web search providers</Em> receive search terms built from the details you added and allowed: your name (alone
              or with a city, employer or school), email addresses, usernames, phone numbers, and, if you turned on property or
              business records, a property’s street and city or a business’s name and state.
            </>,
            <>
              <Em>Breach data providers</Em> (such as Have I Been Pwned) receive your email addresses to check them against
              known breaches. We also read the provider’s public list of breaches, which involves no personal data.
            </>,
            <>
              <Em>Email account lookup</Em>, where available, sends the email address you choose to check to the lookup
              service.
            </>,
            <>
              <Em>Public web pages.</Em> To capture evidence and re-check whether a listing is gone, our servers open the
              listing’s public page. The site sees a request from TwinID, not from you.
            </>,
            <>
              <Em>Email delivery</Em> providers receive your email address and the content of the emails we send you
              (confirmation links, password resets, alerts and the weekly summary).
            </>,
            <>
              <Em>Hosting and storage</Em> providers store our database and files on our behalf in the United States.
            </>,
          ]}
        />
        <p>
          <Em>Removal requests.</Em> TwinID prepares each request with the least information the site needs to find the
          listing, and nothing is sent until you approve it. Today you send each request yourself, so the site receives
          whatever you send it. Sending requests on your behalf as your authorized agent is coming soon; it will need your
          separate written authorization and your approval of each request.
        </p>
        <p>
          <Em>Staff access.</Em> Support staff cannot see your personal details. An administrator can open them only for a
          documented reason; that access is logged and you are notified in the app.
        </p>
      </LegalSection>

      <LegalSection id="sell" title="5. We do not sell your personal information">
        <p>
          We do not sell your personal information, and we do not share it for cross-context behavioral advertising. We do
          not give it to data brokers, advertisers or anyone else, in any form. We use sensitive details (like your phone
          number, date of birth or address) only to provide the service you asked for.
        </p>
        <p>
          We may disclose information if the law requires it, to protect the rights and safety of our users or others, or as
          part of a merger or sale of our business, in which case this policy continues to apply to your information.
        </p>
      </LegalSection>

      <LegalSection id="retention" title="6. How long we keep it, and deleting it">
        <p>
          We keep your information while your account is open. You can remove individual details, uploaded résumés and
          findings at any time; deleting a résumé deletes the file from our file storage.
        </p>
        <p>
          You can delete your account yourself from <DocLink href="/app/security">Security</DocLink>. You are signed out
          everywhere straight away. For 7 days you can change your mind: sign in with your password and choose to cancel the
          deletion. After that we permanently delete your account and everything linked to it, including your details,
          findings, evidence records, removal requests, consent history and usage events, and the files we kept for you in
          our file storage (résumé uploads, page captures and evidence uploads). Files are deleted before the database
          records that point to them, so if our file storage is unavailable the deletion is retried until both are done.
        </p>
        <p>
          One thing is handled differently. Entries in the security log are kept after deletion, because removing them would
          break the log’s tamper protection. They hold the time, IP address, browser, the kind of action and record IDs (and,
          for staff access, the reason given), not your name, email, phone number or address, and once your account is gone
          the IDs no longer link to anything.
        </p>
      </LegalSection>

      <LegalSection id="choices" title="7. Your choices and rights">
        <Bullets
          items={[
            <>
              <Em>Download a copy</Em> of everything we hold about your account as one file, from Security (Download your
              data) or Your details (Export): your account and sign-in records, your details, consent choices and their
              history, findings, removal requests and replies, evidence, verifications, alerts, monitoring, guidance
              progress, score history, scans and the searches they ran, usage events and your entries in the security log.
              Stored files (résumés, page captures, evidence uploads) are listed with a link to download each one.
            </>,
            <>
              <Em>Correct</Em> your details at any time in Your details.
            </>,
            <>
              <Em>Delete</Em> details one by one, or your whole account (above).
            </>,
            <>
              <Em>Choose what we search.</Em> Turn each kind of search on or off in What we scan. Turning one off stops future
              searches of it.
            </>,
            <>
              <Em>Stop alerts and weekly summaries</Em> by turning off monitoring.
            </>,
          ]}
        />
        <p>
          <Em>California and other US states.</Em> Depending on where you live, laws such as the California Consumer Privacy
          Act (as amended by the CPRA) give you the right to know what personal information we collect, use and disclose; to
          get a copy of it; to correct it; to delete it; to opt out of its sale or sharing (we do neither); and to limit the
          use of sensitive personal information (we use it only to provide the service). We will not treat you differently for
          using these rights. You can use most of them yourself in the app, or ask us at [Contact email]. We will confirm your
          identity before acting on a request, and you may use an authorized agent to make a request for you.
        </p>
      </LegalSection>

      <LegalSection id="security" title="8. How we protect it">
        <p>
          Sensitive fields are encrypted in our database, passwords are stored only as strong hashes, sign-in can use two-step
          codes or passkeys, sessions can be ended at any time, and every sensitive action is written to a tamper-evident log.
          Read more on our <DocLink href="/security">Security</DocLink> page. No system is perfectly secure; if we learn of a
          breach affecting your information, we will notify you and the authorities as the law requires.
        </p>
      </LegalSection>

      <LegalSection id="eligibility" title="9. US only, adults only">
        <p>
          TwinID is for US residents aged 18 or older, and is not directed to children. We do not knowingly collect
          information from anyone under 18; if you believe a child has given us information, contact us and we will delete
          it.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="10. Changes to this policy">
        <p>
          If we change this policy we will update the date at the top. If a change materially affects how we handle your
          information, we will tell you in the app or by email before it takes effect.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="11. Contact">
        <p>
          [Company legal name], [Postal address]. Email: [Contact email].
        </p>
      </LegalSection>
    </LegalPage>
  );
}
