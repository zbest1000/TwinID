/**
 * Assisted opt-out — the plan the local helper (scripts/optout-assist.mjs) follows.
 *
 * Most people-search sites only take removal requests through a web form guarded by a
 * CAPTCHA and an emailed confirmation link. TwinID does not bypass either. Instead it
 * prepares a plan per approved request; the helper opens the broker's form in a visible
 * browser on the user's own computer, fills the fields it recognises, and leaves the
 * CAPTCHA, the final check and the Submit button to the user.
 *
 * The helper never clicks anything. It recognises fields from the form's own labels with
 * the rules below, so one generic plan covers every broker that has an opt-out form on
 * file, without a per-site script that breaks when a site is redesigned.
 *
 * Pure: no I/O. The rules are plain regular-expression source strings so the helper (a
 * plain Node script) applies exactly what is tested here.
 */

export type AssistFieldKey = 'listingUrl' | 'email' | 'firstName' | 'lastName' | 'fullName' | 'city' | 'state';

export interface AssistFieldRule {
  key: AssistFieldKey;
  /** Case-insensitive pattern matched against a field's label, placeholder, name and id. */
  pattern: string;
  /** Input types this rule also claims outright (e.g. type="email"). */
  types?: string[];
}

/** Order matters: the first rule that matches a field wins. */
export const ASSIST_FIELD_RULES: AssistFieldRule[] = [
  { key: 'email', pattern: 'e-?mail', types: ['email'] },
  { key: 'listingUrl', pattern: '\\b(url|link|web ?address)\\b|profile|record|listing', types: ['url'] },
  { key: 'firstName', pattern: 'first[ _-]?name|given[ _-]?name|\\bfname\\b' },
  { key: 'lastName', pattern: 'last[ _-]?name|surname|family[ _-]?name|\\blname\\b' },
  { key: 'fullName', pattern: 'full[ _-]?name|your name|^\\s*name\\s*\\*?\\s*$|\\bname\\b' },
  { key: 'city', pattern: '\\bcity\\b|\\btown\\b' },
  { key: 'state', pattern: '\\bstate\\b|province' },
];

/** Never typed into: sign-in, payment, search-the-site and consent controls. */
export const ASSIST_SKIP = {
  types: ['hidden', 'password', 'checkbox', 'radio', 'file', 'submit', 'button', 'image', 'reset', 'search'],
  text: 'password|captcha|card|cvv|ssn|social security|search|coupon|promo',
};
const SKIP_TYPES = new Set(ASSIST_SKIP.types);
const SKIP_TEXT = new RegExp(ASSIST_SKIP.text, 'i');

export interface FieldDescriptor {
  /** Lower-case tag: input | textarea | select. */
  tag: string;
  /** The input's type attribute (blank for textarea/select). */
  type: string;
  /** Label text, placeholder, aria-label, name and id, joined with spaces. */
  text: string;
}

/** Which of the user's values belongs in this field, if any. */
export function matchField(field: FieldDescriptor, rules: AssistFieldRule[] = ASSIST_FIELD_RULES): AssistFieldKey | null {
  const type = field.type.toLowerCase();
  if (SKIP_TYPES.has(type) || SKIP_TEXT.test(field.text)) return null;
  for (const rule of rules) {
    if (rule.types?.includes(type)) return rule.key;
  }
  for (const rule of rules) {
    if (new RegExp(rule.pattern, 'i').test(field.text)) return rule.key;
  }
  return null;
}

export interface AssistPlanEntry {
  actionId: string;
  broker: string;
  /** The broker's opt-out form. */
  optOutUrl: string;
  /** The user's listings on this broker that the request is about. */
  listingUrls: string[];
  /** What the broker is known to ask for (directory), in words. */
  requirements: string[];
  /** Values the helper may type. Only what an opt-out form needs to find the record. */
  values: Partial<Record<AssistFieldKey, string>>;
}

export interface AssistPlan {
  version: 1;
  rules: AssistFieldRule[];
  /** Controls the helper must never type into (same lists matchField uses). */
  skip: { types: string[]; text: string };
  /** Shown by the helper before it starts. */
  notice: string;
  entries: AssistPlanEntry[];
  /** Approved requests the helper cannot open, with the reason. */
  skipped: Array<{ broker: string; reason: string }>;
}

export interface AssistRequest {
  actionId: string;
  broker: string | null;
  listingUrl: string;
  /** How the broker takes requests, from the directory. */
  method: string | null;
  optOutUrl: string | null;
  requirements: string[];
}

export interface AssistPerson {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
}

const FORM_METHODS = new Set(['online_form', 'online_and_email']);

export const ASSIST_NOTICE =
  'TwinID fills in the fields it recognises and then stops. You solve any CAPTCHA, check the form and press Submit yourself. Nothing is sent without you.';

function isHttps(url: string | null): url is string {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * One entry per broker (several listings on one site share a form), in the order given.
 * Requests whose broker has no https opt-out form on file are listed under `skipped`.
 */
export function buildAssistPlan(requests: AssistRequest[], person: AssistPerson): AssistPlan {
  const values: AssistPlanEntry['values'] = {};
  if (person.firstName) values.firstName = person.firstName;
  if (person.lastName) values.lastName = person.lastName;
  const full = [person.firstName, person.lastName].filter(Boolean).join(' ');
  if (full) values.fullName = full;
  if (person.email) values.email = person.email;
  if (person.city) values.city = person.city;
  if (person.state) values.state = person.state;

  const entries = new Map<string, AssistPlanEntry>();
  const skipped: AssistPlan['skipped'] = [];
  for (const r of requests) {
    const broker = r.broker ?? 'This site';
    if (!FORM_METHODS.has(r.method ?? '') || !isHttps(r.optOutUrl)) {
      if (!skipped.some((s) => s.broker === broker)) {
        skipped.push({ broker, reason: 'No opt-out web form on file for this site. Use the steps in the request.' });
      }
      continue;
    }
    const existing = entries.get(r.optOutUrl);
    if (existing) {
      if (!existing.listingUrls.includes(r.listingUrl)) existing.listingUrls.push(r.listingUrl);
      continue;
    }
    entries.set(r.optOutUrl, {
      actionId: r.actionId,
      broker,
      optOutUrl: r.optOutUrl,
      listingUrls: [r.listingUrl],
      requirements: r.requirements,
      values: { ...values, listingUrl: r.listingUrl },
    });
  }
  return { version: 1, rules: ASSIST_FIELD_RULES, skip: ASSIST_SKIP, notice: ASSIST_NOTICE, entries: [...entries.values()], skipped };
}
