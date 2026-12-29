import type { Metadata } from 'next';
import { Bullets, DocLink, Em, LegalPage, LegalSection } from '../../components/legal-page';

export const metadata: Metadata = {
  title: 'Terms of Service — TwinID',
  description: 'The rules for using TwinID, what it can and cannot do, and the limits of our responsibility.',
};

/*
 * Written from what the product does (see docs/LEGAL_REVIEW.md). Agent sending and paid
 * plans are described as coming soon because they are off in this release; update this
 * page before turning either on.
 */
export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated={<>Effective [Effective date]</>}
      summary={[
        'TwinID finds where your own details appear online, estimates how likely each result is to be you, prepares removal requests you approve, and re-checks the pages.',
        'We cannot guarantee that anything will be removed, or that our results are complete or correct. Sites decide what they remove, and confidence scores are estimates.',
        'Use TwinID only for yourself, with accurate details. Looking up anyone else is not allowed.',
        'TwinID is free today. Paid plans are coming soon, and nothing is charged.',
        'You can stop using TwinID and delete your account at any time.',
      ]}
    >
      <LegalSection id="agreement" title="1. These terms">
        <p>
          These terms are an agreement between you and [Company legal name] (&ldquo;TwinID&rdquo;, &ldquo;we&rdquo;,
          &ldquo;us&rdquo;). By creating an account or using TwinID you agree to them. Our{' '}
          <DocLink href="/privacy">Privacy Policy</DocLink> explains how we handle your information.
        </p>
      </LegalSection>

      <LegalSection id="eligibility" title="2. Who can use TwinID">
        <p>
          You must be at least 18 years old and a resident of the United States, and you confirm that you are 18 or older
          when you create your account. An account is for one person, and covers only that person: you.
        </p>
      </LegalSection>

      <LegalSection id="service" title="3. What TwinID does, and its limits">
        <p>
          TwinID searches the kinds of public sources you allow (web search results, people-search sites, breach records,
          and, if you choose, property and business records) for the details you give us. For each result it shows which of
          your details matched and estimates how likely it is to be you. For results you confirm, it prepares removal
          requests for you to approve, tracks the response deadline, keeps evidence, and re-checks the page. It can also
          monitor for new results and re-check past removals.
        </p>
        <p>Please understand what TwinID cannot do:</p>
        <Bullets
          items={[
            <>
              <Em>No guarantee of removal.</Em> Websites and data brokers decide whether to remove anything. A site saying it
              removed a listing is not the same as the listing being gone, and listings can reappear. Public records, such as
              county property records and state business filings, usually cannot be removed at all.
            </>,
            <>
              <Em>No guarantee of completeness or accuracy.</Em> We only see what the services we use return. Results can be
              missing, out of date, or about someone else.
            </>,
            <>
              <Em>Confidence scores and risk levels are estimates,</Em> not facts. Check each result before you act on it.
            </>,
            <>
              <Em>Not legal, financial or identity-theft advice.</Em> Protection plans are general information. For legal
              advice, talk to a lawyer.
            </>,
          ]}
        />
        <p>
          Some features may be labelled &ldquo;Coming soon&rdquo; or &ldquo;Beta&rdquo;. Coming soon features are not offered
          yet. Beta features work but are still being verified, and may change.
        </p>
      </LegalSection>

      <LegalSection id="responsibilities" title="4. Your responsibilities">
        <Bullets
          items={[
            'Only add details about yourself, and keep them accurate. Do not add another person’s name, email, phone number, address or business.',
            'Do not use TwinID to look up, locate, monitor or profile anyone else, including relatives, partners, employees, customers or strangers.',
            'Only confirm a result as yours if it is about you, and only send removal requests about yourself.',
            'Keep your password and sign-in methods safe, and tell us if you think someone else has used your account.',
            'Follow the law, including the terms of any site you contact.',
          ]}
        />
      </LegalSection>

      <LegalSection id="requests" title="5. Removal requests and acting on your behalf">
        <p>
          TwinID prepares each removal request with the least information the site needs, and nothing is sent until you
          approve it. Today, you send each request yourself; we track the reply deadline and re-check the page.
        </p>
        <p>
          <Em>Sending requests on your behalf is coming soon.</Em> When it is available, TwinID will send a request as your
          authorized agent only after you give a separate written authorization in the app and approve that specific request.
          You will be able to revoke the authorization at any time.
        </p>
      </LegalSection>

      <LegalSection id="acceptable-use" title="6. Acceptable use">
        <p>You agree not to:</p>
        <Bullets
          items={[
            'use TwinID to harass, stalk, threaten or harm anyone, or for any unlawful purpose;',
            'give us details that are not yours, or impersonate anyone;',
            'try to get around consent switches, rate limits, security or access controls;',
            'scrape, copy or resell TwinID or its results, or use automated means to access it beyond normal use of the app;',
            'interfere with the service, probe it for vulnerabilities outside our published disclosure policy, or try to access other people’s data;',
            'use TwinID to make decisions about anyone’s eligibility for credit, insurance, employment or housing. TwinID is not a consumer reporting agency.',
          ]}
        />
      </LegalSection>

      <LegalSection id="plans" title="7. Plans and payment">
        <p>
          TwinID is free to use today, and every feature that is available works on the Free plan. Paid plans are coming
          soon. We do not take payment details and do not charge you. Before any paid plan is offered we will publish its
          price and terms, and nothing will be charged without your clear agreement.
        </p>
      </LegalSection>

      <LegalSection id="termination" title="8. Ending your account">
        <p>
          You can delete your account at any time from <DocLink href="/app/security">Security</DocLink>. You have 7 days to
          change your mind by signing in with your password and cancelling the deletion; after that your account, including
          the files we stored for you, is permanently deleted as described in the Privacy Policy.
        </p>
        <p>
          We may suspend or close an account that breaks these terms, puts others at risk, or that we are required to close by
          law. Where it is safe and lawful, we will tell you why.
        </p>
      </LegalSection>

      <LegalSection id="ip" title="9. Our service and your content">
        <p>
          TwinID, its software and its design belong to us. You keep the rights to the details and files you give us, and you
          let us use them only to provide TwinID to you. Results include text and links from third-party sites, which belong
          to their owners; we are not responsible for those sites.
        </p>
      </LegalSection>

      <LegalSection id="disclaimers" title="10. Disclaimers">
        <p>
          TwinID is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. To the fullest extent the law allows, we make
          no warranties, express or implied, including warranties of merchantability, fitness for a particular purpose,
          accuracy and non-infringement, and we do not promise that the service will be uninterrupted or error-free.
        </p>
      </LegalSection>

      <LegalSection id="liability" title="11. Limitation of liability">
        <p>
          To the fullest extent the law allows, TwinID will not be liable for any indirect, incidental, special,
          consequential or punitive damages, or for any loss of data, profits or opportunity, arising from your use of the
          service, even if we were told they were possible. Our total liability for any claim relating to TwinID is limited to
          the greater of the amount you paid us in the 12 months before the claim or US $100. Some places do not allow these
          limits, so they may not all apply to you.
        </p>
      </LegalSection>

      <LegalSection id="indemnity" title="12. Your responsibility to us">
        <p>
          If you use TwinID in breach of these terms, for example by looking up someone else, you agree to cover the
          reasonable costs and claims that result for us, to the extent the law allows.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="13. Changes">
        <p>
          We may update these terms. We will change the date at the top and, for changes that materially affect you, tell you
          in the app or by email before they take effect. If you keep using TwinID after that, the new terms apply.
        </p>
      </LegalSection>

      <LegalSection id="law" title="14. Governing law">
        <p>These terms are governed by [Governing law / venue].</p>
      </LegalSection>

      <LegalSection id="contact" title="15. Contact">
        <p>
          [Company legal name], [Postal address]. Email: [Contact email].
        </p>
      </LegalSection>
    </LegalPage>
  );
}
