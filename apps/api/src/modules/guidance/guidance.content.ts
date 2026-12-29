import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { GUIDANCE_TOPICS, type GuidanceTopic } from '../discovery/public-records.js';

/**
 * Guidance content served by GET /guidance/:topic, shared by the web app and emails.
 * Factual, US-specific, calm. Links point ONLY at official sites we are certain of
 * (irs.gov, ssa.gov, identitytheft.gov, annualcreditreport.com, consumer.ftc.gov);
 * anything else is described without a link. Every string runs through the
 * no-removal-guarantee guardrail (see assertGuidanceCopy + guidance.test.ts).
 *
 * TwinID never asks for, collects or stores a Social Security number. IRS records are
 * not public and are never "checked" — tax-identity guidance is advice, not a lookup.
 */

export { GUIDANCE_TOPICS, type GuidanceTopic };

export interface GuidanceStep {
  /** Stable id (used for per-user completion). */
  id: string;
  title: string;
  detail: string;
  link?: { label: string; url: string };
  /** Rough effort, e.g. "10 minutes". */
  effort: string;
  /** Optional / situational steps do not count towards `planComplete`. */
  optional: boolean;
}

export interface GuidanceTopicContent {
  topic: GuidanceTopic;
  title: string;
  summary: string;
  steps: GuidanceStep[];
  limits: string[];
}

const FTC_FREEZE = {
  label: 'FTC: credit freezes and fraud alerts',
  url: 'https://consumer.ftc.gov/articles/what-know-about-credit-freezes-and-fraud-alerts',
};
const IRS_IP_PIN = { label: 'IRS: Get an Identity Protection PIN', url: 'https://www.irs.gov/identity-theft-fraud-scams/get-an-identity-protection-pin' };
const IRS_ACCOUNT = { label: 'IRS: Your online account', url: 'https://www.irs.gov/payments/your-online-account' };
const NOT_ADVICE = 'This is general information, not legal, tax or financial advice.';

const CONTENT: Record<GuidanceTopic, GuidanceTopicContent> = {
  'government-id': {
    topic: 'government-id',
    title: 'Protect your identity after a government ID number was exposed',
    summary:
      'A breach or a public page included a government ID number such as a Social Security, passport, driver’s licence or tax ID number. The number cannot be pulled back from copies already in circulation, but these free steps make it much harder for anyone to open credit, file taxes or claim benefits in your name.',
    steps: [
      {
        id: 'credit-freeze',
        title: 'Freeze your credit with Equifax, Experian and TransUnion',
        detail:
          'A credit freeze stops new credit being opened in your name. It is free by law, does not affect your credit score, and you can lift it temporarily when you apply for credit yourself. You need to place it separately with each of the three bureaus, on their own websites or by phone.',
        link: FTC_FREEZE,
        effort: 'About 30–45 minutes for all three',
        optional: false,
      },
      {
        id: 'fraud-alert',
        title: 'Consider a fraud alert',
        detail:
          'A fraud alert asks lenders to verify your identity before opening credit. It is free and lasts one year; contact one bureau and it tells the other two. If your identity has already been misused, an extended alert lasts seven years. A freeze is stronger, but an alert is quicker and can be used alongside it.',
        link: FTC_FREEZE,
        effort: '10 minutes',
        optional: true,
      },
      {
        id: 'irs-ip-pin',
        title: 'Get an IRS Identity Protection PIN',
        detail:
          'An IP PIN is a six-digit number the IRS issues each year. A federal tax return filed with your Social Security number but without your IP PIN is rejected, which blocks most tax-refund fraud. Anyone who can verify their identity can sign up.',
        link: IRS_IP_PIN,
        effort: '15–20 minutes, then once a year',
        optional: false,
      },
      {
        id: 'check-credit-reports',
        title: 'Check your credit reports',
        detail:
          'Look for accounts, addresses or inquiries you do not recognise. Reports from all three bureaus are free at AnnualCreditReport.com, the official site.',
        link: { label: 'AnnualCreditReport.com', url: 'https://www.annualcreditreport.com' },
        effort: '20 minutes',
        optional: false,
      },
      {
        id: 'ssa-account',
        title: 'Create or secure your my Social Security account',
        detail:
          'Creating the account yourself means nobody else can create one with your number and redirect benefits. Use a strong, unique password and turn on the extra sign-in protection offered.',
        link: { label: 'SSA: my Social Security', url: 'https://www.ssa.gov/myaccount/' },
        effort: '15 minutes',
        optional: false,
      },
      {
        id: 'irs-account',
        title: 'Create or secure your IRS online account',
        detail:
          'As with Social Security, claiming your own IRS online account first stops someone else from doing it. It also lets you see what has been filed under your number.',
        link: IRS_ACCOUNT,
        effort: '15 minutes',
        optional: false,
      },
      {
        id: 'report-misuse',
        title: 'If you see misuse, report it at IdentityTheft.gov',
        detail:
          'If you find accounts, tax filings or benefits you did not open, IdentityTheft.gov (run by the FTC) gives you a personal recovery plan and an identity theft report you can use with banks and the bureaus.',
        link: { label: 'IdentityTheft.gov', url: 'https://www.identitytheft.gov' },
        effort: 'Only if needed; about 30 minutes to start',
        optional: true,
      },
    ],
    limits: [
      'TwinID does not ask for, collect or store your Social Security number. It only knows that a breach report or a public page included a government ID number.',
      'TwinID cannot see your credit files, IRS records or Social Security records, and does not check them.',
      'An exposed ID number cannot be pulled back from copies that are already circulating; these steps reduce what someone can do with it.',
      'A credit freeze does not stop misuse of accounts you already have — keep an eye on your statements.',
      NOT_ADVICE,
    ],
  },

  'tax-identity': {
    topic: 'tax-identity',
    title: 'Protect your tax identity',
    summary:
      'Tax identity theft is when someone files a return or claims a refund using your Social Security number. IRS records are not public, so TwinID cannot check them. What TwinID can do is spot breaches that included tax records or ID numbers, find public tax-lien records under your name, and walk you through the protections below.',
    steps: [
      {
        id: 'irs-ip-pin',
        title: 'Get an IRS Identity Protection PIN',
        detail:
          'With an IP PIN, an e-filed federal return that uses your Social Security number without the PIN is rejected. You get a new PIN each year in your IRS online account.',
        link: IRS_IP_PIN,
        effort: '15–20 minutes, then once a year',
        optional: false,
      },
      {
        id: 'irs-account-review',
        title: 'Review your IRS online account',
        detail:
          'Sign in to see returns filed under your number, your tax transcripts, payments and notices. Anything you do not recognise is worth acting on quickly.',
        link: IRS_ACCOUNT,
        effort: '15 minutes',
        optional: false,
      },
      {
        id: 'form-14039',
        title: 'If a return was filed in your name, file Form 14039',
        detail:
          'Form 14039 (Identity Theft Affidavit) tells the IRS that someone used your number. You can also start it through IdentityTheft.gov. Keep filing your own return as normal; the IRS may ask you to verify your identity.',
        link: { label: 'IRS: About Form 14039', url: 'https://www.irs.gov/forms-pubs/about-form-14039' },
        effort: 'Only if needed; about 30 minutes',
        optional: true,
      },
      {
        id: 'state-tax-agency',
        title: 'Check your state tax agency',
        detail:
          'If your state has an income tax, its tax agency handles state returns separately from the IRS. Many have their own identity-theft reporting process; check your state tax agency’s website for its steps.',
        effort: '10 minutes',
        optional: true,
      },
      {
        id: 'file-early',
        title: 'E-file as early as you can',
        detail:
          'A fraudulent return filed before yours is the usual problem. Filing early — together with an IP PIN — leaves less room for someone else to file first.',
        effort: 'Each tax season',
        optional: false,
      },
    ],
    limits: [
      'IRS records are not public. TwinID cannot see them and never claims to check them.',
      'TwinID cannot tell whether someone has filed a tax return in your name; your IRS online account can.',
      'Public tax-lien records found by search are public court or county records and generally cannot be removed.',
      NOT_ADVICE,
    ],
  },

  'property-records': {
    topic: 'property-records',
    title: 'Property records: what they show and what you can do',
    summary:
      'When you buy a home, the deed and tax records are filed with your county and are public by law. Real-estate portals and people-search sites copy them. TwinID finds where your address appears, shows what each page exposes, and points you to the copies that can be removed. The county record itself generally stays public.',
    steps: [
      {
        id: 'understand-county-records',
        title: 'Know what your county record shows',
        detail:
          'County assessor and recorder records usually list the owner’s name, the property address, a mailing address, the sale price and date, the assessed value and the tax history. They are public so that ownership and property taxes can be checked, and they generally cannot be removed.',
        effort: '5 minutes',
        optional: false,
      },
      {
        id: 'mailing-address',
        title: 'Use a different mailing address on the tax record',
        detail:
          'Many county assessors let you set a separate mailing address (for example a PO box) for tax bills. That keeps a second address of yours from being copied by sites that scrape the record. Check with your county assessor.',
        effort: '15 minutes',
        optional: true,
      },
      {
        id: 'portal-claim',
        title: 'Claim your home on real-estate portals',
        detail:
          'Zillow, Redfin and Realtor.com keep a page for most homes and do not delete them, but as the owner you can claim the home to correct details and ask for old listing photos to be taken down.',
        effort: '10 minutes per site',
        optional: false,
      },
      {
        id: 'resident-listings',
        title: 'Opt out of resident listings where a site allows it',
        detail:
          'Some address-based sites list who lives at an address along with phone numbers and relatives. Many of these accept opt-out requests; use the removal workflow on those findings in TwinID. The address page itself usually stays.',
        effort: '5–10 minutes per site',
        optional: false,
      },
      {
        id: 'address-confidentiality',
        title: 'See whether you qualify for your state’s address confidentiality program',
        detail:
          'Most states run an address confidentiality program for survivors of domestic violence, stalking or similar threats, and some protect judges, police officers or other public servants. It gives you a substitute address and can shield some records. Eligibility and coverage vary by state; your state’s attorney general or secretary of state runs it.',
        effort: 'An application; varies by state',
        optional: true,
      },
      {
        id: 'future-titling',
        title: 'For a future purchase, consider titling through a trust or LLC',
        detail:
          'Holding a home in a trust or an LLC can keep your personal name off the deed index for that purchase. It has costs, tax and lending implications, and does not change past records. This is for information only, not legal advice — talk to a real-estate attorney.',
        effort: 'Only when buying',
        optional: true,
      },
    ],
    limits: [
      'County property records are public by law and generally cannot be removed.',
      'Portals and directories can re-copy the public record at any time, so a page may come back.',
      'TwinID only searches for your own properties. It never builds profiles of co-owners, neighbours or anyone else named on a record.',
      NOT_ADVICE,
    ],
  },

  'business-records': {
    topic: 'business-records',
    title: 'Business records: keep your home address off them',
    summary:
      'State business filings list a registered agent and a business address, and directories copy them. If you used your home address, it is now public. Official filings generally stay public, but you can change what future filings show and ask the sites that copy them to update.',
    steps: [
      {
        id: 'registered-agent',
        title: 'Use a registered agent service',
        detail:
          'A registered agent receives legal mail for the business. Using a commercial registered agent service puts the agent’s address on the state record instead of yours. It usually costs an annual fee.',
        effort: '30 minutes to sign up',
        optional: false,
      },
      {
        id: 'commercial-address',
        title: 'Use a commercial or virtual business address',
        detail:
          'Use a business address, shared office or virtual mailbox as the principal and mailing address instead of your home. Check your state’s rules first: some require a physical street address for certain fields.',
        effort: '30 minutes',
        optional: false,
      },
      {
        id: 'amend-registration',
        title: 'File an amendment to change the listed address',
        detail:
          'File a change of address or registered agent with your secretary of state (often online, sometimes for a small fee). Future filings show the new address. Older filings usually stay in the public record history.',
        effort: '20–30 minutes',
        optional: false,
      },
      {
        id: 'whois-privacy',
        title: 'Turn on domain privacy for your website',
        detail:
          'If your business has a domain, registration data can show your name, address, phone and email. Most registrars offer a privacy or proxy service that replaces your details; turn it on in your registrar account.',
        effort: '5 minutes',
        optional: true,
      },
      {
        id: 'opencorporates-redaction',
        title: 'Ask OpenCorporates to update or redact your details',
        detail:
          'OpenCorporates republishes official registry data and runs a request process for removing or redacting personal details such as a home address. It usually expects the official record to be corrected first, so do this after your amendment.',
        effort: '10 minutes',
        optional: true,
      },
      {
        id: 'directory-refresh',
        title: 'Ask business directories to refresh their copy',
        detail:
          'Directories such as Bizapedia, Buzzfile and Dun & Bradstreet copy state filings on their own schedules. Once the official record is updated, ask them to update their listing (D&B lets owners edit their business details).',
        effort: '10 minutes per site',
        optional: true,
      },
    ],
    limits: [
      'Official business filings are public records; older filings usually remain visible after you change the address.',
      'Directories copy filings on their own schedules and may show old details for a while.',
      'TwinID only searches for businesses you own or run. It never builds profiles of other owners, officers or agents named on a filing.',
      NOT_ADVICE,
    ],
  },
};

export function isGuidanceTopic(topic: string): topic is GuidanceTopic {
  return (GUIDANCE_TOPICS as readonly string[]).includes(topic);
}

export function guidanceContent(topic: GuidanceTopic): GuidanceTopicContent {
  return CONTENT[topic];
}

/** Steps that must all be completed for the plan to count as done. */
export function requiredStepIds(topic: GuidanceTopic): string[] {
  return CONTENT[topic].steps.filter((s) => !s.optional).map((s) => s.id);
}

export function isPlanComplete(topic: GuidanceTopic, completed: Iterable<string>): boolean {
  const done = new Set(completed);
  return requiredStepIds(topic).every((id) => done.has(id));
}

/** Guardrail check over every string in a topic (used at module load in tests). */
export function assertGuidanceCopy(c: GuidanceTopicContent): void {
  assertNoRemovalGuarantee(
    [c.title, c.summary, ...c.limits, ...c.steps.flatMap((s) => [s.title, s.detail, s.effort, s.link?.label ?? ''])].join('\n'),
  );
}
