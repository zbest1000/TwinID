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
  ssn: 'Your Social Security number appears in exposed data. A credit freeze is the strongest step; watch for accounts you did not open.',
  payment: 'Payment or bank details were exposed. Watch your statements and ask your bank about replacing the card.',
  address: 'Your home address is exposed. Requesting removal from the broker listings that show it reduces this the most.',
  dob: 'Your date of birth is exposed. It is often used to check identity, so be wary of calls or messages that already know it.',
  location: 'Location or IP data tied to you is exposed. On its own it is low harm; it adds detail to a profile of you.',
  security_qa: 'Security questions or answers were exposed. Change them anywhere you reused them.',
  relative: 'A relative was linked to you on a public listing. Brokers connect family members to build a fuller profile.',
};

export const SIGNAL_HELP: Record<string, string> = {
  email:
    'Your email links accounts and breaches together. Use a separate address for sign-ups and turn on two-step sign-in where it appears in a breach.',
  phone: 'Your phone number is a common key for people-search sites and scam calls. Requesting removal from brokers that list it helps the most.',
  name: 'Your name on its own is common; it becomes identifying next to an address, phone or relatives. Start with the listings that show those together.',
  username: 'A reused username lets people connect your accounts. Consider changing it on accounts you no longer use.',
  location: 'Your city narrows down which listings are about you. It is low harm alone.',
  address: 'Your home address is the most sensitive detail brokers publish. Request removal from the listings that show it first.',
  employer: 'Your employer is often public by choice (for example a work profile). Review it if you would rather it was not linked to you.',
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
};

export function sourceHelp(type?: string | null) {
  return (type && SOURCE_HELP[type]) || 'Review the finding to decide whether to request removal. We check and show you the result.';
}
