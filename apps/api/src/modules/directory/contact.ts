import type { directory, schema } from '@twinid/db';
import { config } from '../../config.js';

/**
 * "Who to contact, and what will they ask for": one view of a directory record, used by
 * the finding drawer, the actions drawer, the user directory and the removal request
 * itself. Instructions are TwinID's own words, generated from the structured fields.
 * Pure — no I/O.
 */

export type DirectoryRow = directory.DirectoryRow;

export const METHOD_LABEL: Record<schema.OptOutMethod, string> = {
  online_form: 'Online form',
  email: 'Email',
  online_and_email: 'Online form or email',
  mail: 'Post or fax',
  phone: 'Phone',
  account_required: 'Account needed',
  parent_handles: 'Handled by another site',
  none_known: 'No known way to opt out',
};

export type RequirementKey = 'listing_url' | 'email_verification' | 'phone_verification' | 'id' | 'account';
const REQUIREMENTS: Array<{ key: RequirementKey; field: keyof DirectoryRow; label: string; text: string }> = [
  { key: 'listing_url', field: 'requiresListingUrl', label: 'Link to your listing', text: 'Have the link to your listing ready.' },
  { key: 'email_verification', field: 'requiresEmailVerification', label: 'Confirm by email', text: 'It sends a confirmation email; the request does not count until you confirm it.' },
  { key: 'phone_verification', field: 'requiresPhoneVerification', label: 'Confirm by phone', text: 'It confirms by phone, so use a number you can answer.' },
  { key: 'account', field: 'requiresAccount', label: 'An account', text: 'It wants you to have an account. Use as few details as you can.' },
  { key: 'id', field: 'requiresId', label: 'May ask for ID', text: 'It may ask for a copy of an ID.' },
];

/** Never suggests anything but the person's own genuine document. */
export const ID_ADVICE =
  'Think about whether the removal is worth sending an ID. If you do, send only your own real document, and ask whether you can cover what they do not need, such as the photo and the ID number.';

export type Freshness = 'verified' | 'stale' | 'unverified' | 'changed' | 'broken';

const DAY_MS = 86_400_000;

/** Stored status + age → what to show. "Stale" is a verification that is too old. */
export function freshnessOf(
  row: Pick<DirectoryRow, 'directoryStatus' | 'lastVerifiedAt'>,
  now = new Date(),
  staleDays = config.directory.staleDays,
): Freshness {
  if (row.directoryStatus !== 'verified') return row.directoryStatus;
  if (!row.lastVerifiedAt) return 'unverified';
  return now.getTime() - row.lastVerifiedAt.getTime() > staleDays * DAY_MS ? 'stale' : 'verified';
}

export function longDate(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export function freshnessText(status: Freshness, lastVerifiedAt: Date | null): string {
  const last = lastVerifiedAt ? longDate(lastVerifiedAt) : null;
  switch (status) {
    case 'verified':
      return `Opt-out details last verified ${last}.`;
    case 'stale':
      return `Opt-out details last verified ${last}. That is a while ago, so the link may have changed.`;
    case 'changed':
      return `These opt-out details may have changed and are waiting for a TwinID check.${last ? ` Last verified ${last}.` : ''}`;
    case 'broken':
      return `The opt-out link did not work at our last checks. Try the broker’s privacy policy or contact page.${last ? ` Last verified ${last}.` : ''}`;
    default:
      return 'Not yet verified by TwinID. The link may have changed.';
  }
}

export interface BrokerRef {
  id: string;
  name: string;
}

export interface BrokerContact {
  id: string;
  name: string;
  type: string;
  website: string | null;
  removalSupported: boolean;
  /** The effective route: the parent's when another site handles this one. */
  method: schema.OptOutMethod | null;
  methodLabel: string;
  optOutUrl: string | null;
  optOutOnListing: boolean;
  contactEmails: string[];
  contactUrl: string | null;
  privacyPolicyUrl: string | null;
  /** What the broker is known to ask for. Empty means "not recorded", not "nothing". */
  requirements: Array<{ key: RequirementKey; label: string }>;
  instructions: string;
  idAdvice: string | null;
  handledBy: BrokerRef | null;
  alsoCovers: BrokerRef[];
  jurisdiction: string | null;
  priorityTier: number;
  /** Whether scans search this site, or TwinID only knows how to opt out of it. */
  scanned: boolean;
  freshness: { status: Freshness; text: string; lastVerifiedAt: string | null; lastCheckedAt: string | null };
}

/** The route a request actually takes: the parent's, when a parent handles this site. */
function effective(row: DirectoryRow, parent: DirectoryRow | null) {
  if (!parent) {
    // "Handled by another site" without the site: fall back to whatever link we hold.
    const method = row.optOutMethod === 'parent_handles' ? (row.optOutUrl ? 'online_form' : null) : row.optOutMethod;
    return { method, optOutUrl: row.optOutUrl, emails: row.contactEmails, onListing: row.optOutOnListing };
  }
  return {
    method: parent.optOutMethod === 'parent_handles' ? ('online_form' as const) : parent.optOutMethod,
    optOutUrl: parent.optOutUrl ?? row.optOutUrl,
    emails: parent.contactEmails.length > 0 ? parent.contactEmails : row.contactEmails,
    onListing: parent.optOutOnListing,
  };
}

function route(name: string, r: ReturnType<typeof effective>, row: DirectoryRow): string {
  const email = r.emails[0];
  const fallback = row.contactUrl
    ? `Use the contact page on ${name}.`
    : row.privacyPolicyUrl
      ? `Look for the request route in its privacy policy.`
      : `Look for a privacy or contact link on the site.`;
  const form = r.optOutUrl
    ? 'Open the opt-out page and fill in the form. Give only what it needs to find your record.'
    : r.onListing
      ? `Open your listing on ${name} and use the remove or opt-out control on that page.`
      : `There is no direct opt-out link on file. ${fallback}`;
  const mail = email ? `Email your request to ${email}.` : `It takes requests by email, but we have no address on file. ${fallback}`;
  switch (r.method) {
    case 'online_form':
      return form;
    case 'email':
      return mail;
    case 'online_and_email':
      return email ? `${form} You can also email ${email}.` : form;
    case 'mail':
      return `It takes requests by post or fax. ${r.optOutUrl ? 'The opt-out page has the form and where to send it.' : `We have no address on file. ${fallback}`}`;
    case 'phone':
      return `It handles requests by phone and may be slow. ${r.optOutUrl ? 'Start from the opt-out page for the current number.' : fallback}`;
    case 'account_required':
      return `You need to sign in to ask for removal. ${r.optOutUrl ? 'Start from the opt-out page.' : fallback}`;
    case 'none_known':
      return `We do not know of a way to opt out of ${name}. The best route is to remove the record at the site it was copied from.`;
    default:
      return `We have not recorded how ${name} takes requests. ${r.optOutUrl ? 'Start from its privacy request page.' : email ? `Start by writing to ${email}.` : fallback}`;
  }
}

export function brokerContact(
  row: DirectoryRow,
  family: { parent?: DirectoryRow | null; children?: DirectoryRow[] } = {},
  now = new Date(),
): BrokerContact {
  const parent = family.parent ?? null;
  const r = effective(row, parent);
  const requirements = REQUIREMENTS.filter((q) => row[q.field] === true || parent?.[q.field] === true);
  const routed = parent
    ? `${parent.sourceName} handles opt-outs for ${row.sourceName}, so send one request there. ${route(parent.sourceName, r, parent)}`
    : route(row.sourceName, r, row);
  const instructions = row.removalNotes?.trim() || [routed, ...requirements.map((q) => q.text)].join(' ');
  // The link a user follows is the parent's, so its health is what matters.
  const basis = parent ?? row;
  const status = freshnessOf(basis, now);
  return {
    id: row.id,
    name: row.sourceName,
    type: row.sourceType,
    website: row.baseUrl,
    removalSupported: row.removalSupported,
    method: r.method,
    methodLabel: r.method ? METHOD_LABEL[r.method] : 'Not recorded',
    optOutUrl: r.optOutUrl,
    optOutOnListing: r.onListing,
    contactEmails: r.emails,
    contactUrl: row.contactUrl ?? parent?.contactUrl ?? null,
    privacyPolicyUrl: row.privacyPolicyUrl,
    requirements: requirements.map(({ key, label }) => ({ key, label })),
    instructions,
    idAdvice: requirements.some((q) => q.key === 'id') ? ID_ADVICE : null,
    handledBy: parent ? { id: parent.id, name: parent.sourceName } : null,
    alsoCovers: (family.children ?? [])
      .map((c) => ({ id: c.id, name: c.sourceName }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    jurisdiction: row.jurisdiction,
    priorityTier: row.priorityTier,
    scanned: row.scanEnabled && row.healthStatus !== 'down',
    freshness: {
      status,
      text: freshnessText(status, basis.lastVerifiedAt),
      lastVerifiedAt: basis.lastVerifiedAt?.toISOString() ?? null,
      lastCheckedAt: basis.lastCheckedAt?.toISOString() ?? null,
    },
  };
}
