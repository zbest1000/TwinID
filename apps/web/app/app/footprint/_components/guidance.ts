/**
 * Plain-language "what you can do" copy for the footprint panel.
 *
 * GET /footprint/graph carries no guidance text, so the per-attribute help below is
 * kept client-side (it moved here unchanged in meaning from the old page). Per-source
 * guidance prefers the API's own `riskExplanation` on the worst finding when we have it.
 * Never promise removal: we request it, then check and show the result.
 */
export const ATTR_HELP: Record<string, string> = {
  credential: 'A password of yours was exposed in a breach. Change it anywhere you reused it and turn on two-step sign-in.',
  malware:
    'Your sign-in details were captured by info-stealer malware. Treat every password saved on that device as exposed: change them and turn on two-step sign-in.',
  ssn: 'A breach reported that a government ID number, such as a Social Security number, was exposed. TwinID does not know or store the number. A credit freeze and an IRS Identity Protection PIN are the strongest steps.',
  government_id:
    'A breach reported that a government ID number, such as a Social Security number, was exposed. TwinID does not know or store the number. A credit freeze and an IRS Identity Protection PIN are the strongest steps.',
  property:
    'A public property record links a home to you. County records generally stay public; some of the sites that copy them will update or remove their copy.',
  business:
    'You are named on a business record. Official filings generally stay public, but you can keep your home address off future filings.',
  payment: 'Payment or bank details were exposed. Watch your statements and ask your bank about replacing the card.',
  address: 'Your home address is exposed. Requesting removal from the broker listings that show it reduces this the most.',
  dob: 'Your date of birth is exposed. It is often used to check identity, so be wary of calls or messages that already know it.',
  location: 'Location or IP data tied to you is exposed. On its own it is low harm; it adds detail to a profile of you.',
  security_qa: 'Security questions or answers were exposed. Change them anywhere you reused them.',
  relative: 'A relative was linked to you on a public listing. Brokers connect family members to build a fuller profile.',
};

/** People that listings tie to you (map "person" nodes), by how they are tied. */
export const PERSON_WORD: Record<string, string> = {
  possible_relative: 'Possible relative',
  listed_together: 'Listed alongside you',
};
export const PERSON_HELP =
  'People-search sites tie this person to you: a page about them also names you, usually as a relative or as someone at the same address. Anyone who looks up one of you is led to the other. Request removal of your own listings first. Each person has to ask for their own listing, so consider sending them the opt-out links.';
export const PERSON_PRIVACY = 'TwinID does not search for this person or keep a profile of them. The name comes from pages that already mention you.';

export const SIGNAL_HELP: Record<string, string> = {
  email:
    'Your email links accounts and breaches together. Use a separate address for sign-ups and turn on two-step sign-in where it appears in a breach.',
  phone: 'Your phone number is a common key for people-search sites and scam calls. Requesting removal from brokers that list it helps the most.',
  name: 'Your name on its own is common; it becomes identifying next to an address, phone or relatives. Start with the listings that show those together.',
  username: 'A reused username lets people connect your accounts. Consider changing it on accounts you no longer use.',
  location: 'Your city narrows down which listings are about you. It is low harm alone.',
  address:
    'Your home address is the most sensitive detail brokers publish. Request removal from the broker listings that show it first; county records stay public, but some copies can be removed.',
  employer: 'Your employer is often public by choice (for example a work profile). Review it if you would rather it was not linked to you.',
  business:
    'Business filings and directories name the people behind a business. Using a registered agent and a business address keeps your home off future filings.',
};

export const SOURCE_HELP: Record<string, string> = {
  broker:
    'People-search sites usually accept opt-out requests. You can request removal here; we send it with your evidence, then check and show you the result.',
  breach:
    'A breach cannot be undone, but you can limit the harm: change the password for that account and anywhere you reused it, and turn on two-step sign-in.',
  search_engine:
    'Search results point to pages hosted elsewhere. Acting on the page itself is what changes the result; we re-check it for you.',
  forum: 'Forum posts can often be edited or deleted from your account, or reported to the site.',
  blog: 'Ask the site owner to edit or take down the page, then we re-check it for you.',
  property_record:
    'Property records are public and usually cannot be removed. We show what each page exposes; some real-estate sites let owners update or hide their copy.',
  business_record:
    'Business filings are public and usually cannot be removed. You can change what future filings show and ask directories that copy them to update.',
};

/** The protection plan (`/app/protect/<topic>`) that fits a node, if any. Unknown kinds get none. */
const PLAN_BY_ATTR: Record<string, string> = {
  ssn: 'government-id',
  government_id: 'government-id',
  property: 'property-records',
  business: 'business-records',
};
const PLAN_BY_SIGNAL: Record<string, string> = { address: 'property-records', business: 'business-records' };
const PLAN_BY_SOURCE: Record<string, string> = { property_record: 'property-records', business_record: 'business-records' };
const PLAN_LABEL: Record<string, string> = {
  'government-id': 'Protect your identity',
  'property-records': 'See the property records plan',
  'business-records': 'See the business records plan',
};

export function planFor(kind: 'attribute' | 'signal' | 'source', key?: string | null): { href: string; label: string } | null {
  if (!key) return null;
  const topic = (kind === 'attribute' ? PLAN_BY_ATTR : kind === 'signal' ? PLAN_BY_SIGNAL : PLAN_BY_SOURCE)[key];
  return topic ? { href: `/app/protect/${topic}`, label: PLAN_LABEL[topic] ?? 'See the plan' } : null;
}

export function sourceHelp(type?: string | null) {
  return (type && SOURCE_HELP[type]) || 'Review the finding to decide whether to request removal. We check and show you the result.';
}
