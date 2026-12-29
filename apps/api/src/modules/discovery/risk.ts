import { compositeRisk, riskBandFor, type RiskSubScores, type MatchedSignal } from '@twinid/shared';
import { addressAppearsIn } from './normalize.js';

/**
 * Risk derivation (§8). Six sub-scores + a plain-language explanation, driven by the
 * indicators ACTUALLY DETECTED in a finding — its verified matched signals, its
 * title/snippet text and (for breaches) the provider's exposed-data categories.
 *
 * The source type only sets a small context prior ("this is a broker listing"); it never
 * asserts that a specific detail is exposed. In particular, a phone on the user's profile
 * does NOT make every broker hit a "phone exposure": phone exposure is flagged only when
 * the user's number (or its masked tail, e.g. "***-0199") is present in the finding.
 *
 * Pure and deterministic: same input → same output, no I/O, no clock, no randomness.
 */

export interface RiskInput {
  sourceType: string; // search_engine | forum | blog | broker | breach | paste | property_record | business_record
  /** Signals the match-verification stage confirmed are present in this result. */
  signals: MatchedSignal[];
  breachDataClasses?: string[];
  /**
   * @deprecated Ignored. "The profile has a phone" says nothing about what THIS finding
   * exposes. Pass `knownPhones` so a number in the content can be matched instead.
   */
  hasPhone?: boolean;
  /** The user's own phone numbers (any format), to recognise them or their masked tail in `text`. */
  knownPhones?: string[];
  /** The user's own street lines (address line 1, decrypted in memory) to recognise in `text`. */
  knownAddresses?: string[];
  /** Result content (title + snippet) for §8 indicator detection. */
  text?: string;
}

export type RiskIndicatorKey =
  | 'phone'
  | 'phone_unconfirmed'
  | 'email'
  | 'username'
  | 'own_address'
  | 'address'
  | 'city'
  | 'dob'
  | 'age'
  | 'relatives'
  | 'employer'
  | 'school'
  | 'password'
  | 'security_qa'
  | 'government_id'
  | 'payment'
  | 'heated_language'
  | 'property_ownership'
  | 'home_address_on_business_record'
  | 'business_officer';

export interface RiskResult extends RiskSubScores {
  overall: number;
  explanation: string;
  /** Detected indicators, in a stable order (most serious first). */
  indicators: RiskIndicatorKey[];
}

type Dim = keyof RiskSubScores;
type Weights = Partial<Record<Dim, number>>;

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

// ── Context priors by source type (what KIND of place this is) ───────────────

const SOURCE_PRIOR: Record<string, { add: Weights; reason: string }> = {
  broker: {
    add: { privacy: 40 },
    reason: 'a data broker lists a profile under your name and makes it searchable',
  },
  breach: {
    add: { security: 45, privacy: 20 },
    reason: 'your account details were part of a known data breach',
  },
  paste: {
    add: { security: 40, privacy: 25 },
    reason: 'your details appeared in a public paste',
  },
  forum: {
    add: { reputation: 35, privacy: 10 },
    reason: 'public forum content is tied to your identity',
  },
  blog: { add: { reputation: 25 }, reason: 'a public post mentions you' },
  property_record: {
    add: { privacy: 25 },
    reason: 'a property record links a home to you; county records like this generally stay public',
  },
  business_record: {
    add: { privacy: 15 },
    reason: 'a public business record lists details about a business you run',
  },
};
const DEFAULT_PRIOR: Weights = { privacy: 15, reputation: 10 };

/**
 * A page about the property itself (a real-estate listing, an apartment building's site)
 * that does not name the user. It says a building exists, not who lives in it, so it gets
 * a small prior and none of the address/city weight.
 */
const UNNAMED_PROPERTY_PRIOR = {
  add: { privacy: 8 } as Weights,
  reason: 'a public page describes a property at an address you gave us; it does not name you',
};
const UNNAMED_PROPERTY_IGNORES = new Set<RiskIndicatorKey>(['address', 'city', 'phone_unconfirmed', 'age']);

/** A property record whose verified signals do not include the user's name. */
function isUnnamedPropertyPage(input: RiskInput): boolean {
  return input.sourceType === 'property_record' && !input.signals.some((s) => s.type === 'name_full');
}

// ── Indicator catalogue (ordered most → least serious; this is the output order) ──

const INDICATORS: Array<{ key: RiskIndicatorKey; add: Weights; reason: string }> = [
  {
    key: 'password',
    add: { security: 40 },
    reason: 'a password for this account was exposed (it is never shown here)',
  },
  {
    key: 'government_id',
    add: { security: 35, privacy: 30 },
    reason: 'it exposes a government ID number (such as a Social Security, passport, driver’s licence or tax ID number), which can be used to open accounts in your name',
  },
  { key: 'payment', add: { security: 30, privacy: 10 }, reason: 'it exposes payment or bank details' },
  { key: 'security_qa', add: { security: 20 }, reason: 'it exposes security questions and answers' },
  {
    key: 'home_address_on_business_record',
    add: { privacy: 30, family: 10 },
    reason: 'your home address appears on a business record, which is public and widely copied by business directories',
  },
  {
    key: 'own_address',
    add: { privacy: 40, family: 15 },
    reason: 'it shows a street address you told us is yours, next to other details about you, so it shows where to find you',
  },
  { key: 'address', add: { privacy: 30, family: 10 }, reason: 'it shows a street address' },
  {
    key: 'property_ownership',
    add: { privacy: 25, family: 10 },
    reason: 'it ties your name to a property address, which shows where you live or own a home',
  },
  { key: 'phone', add: { privacy: 25, security: 10 }, reason: 'it shows your phone number' },
  { key: 'dob', add: { privacy: 20, security: 15 }, reason: 'it exposes a date of birth' },
  { key: 'email', add: { privacy: 15, security: 10 }, reason: 'it shows your email address' },
  { key: 'relatives', add: { family: 40, privacy: 10 }, reason: 'it names relatives or household members' },
  {
    key: 'business_officer',
    add: { privacy: 10, security: 10, employment: 5 },
    reason: 'it names you as an owner, officer or registered agent of a business (useful for impersonation and social engineering)',
  },
  {
    key: 'employer',
    add: { employment: 30, security: 10 },
    reason: 'it links you to your employer (useful for social engineering)',
  },
  {
    key: 'heated_language',
    add: { reputation: 20, employment: 10 },
    reason: 'it contains language that could affect your professional reputation',
  },
  { key: 'username', add: { privacy: 10, security: 5 }, reason: 'it shows your username' },
  { key: 'city', add: { privacy: 10 }, reason: 'it names your city' },
  { key: 'phone_unconfirmed', add: { privacy: 10 }, reason: 'it shows a phone number' },
  { key: 'school', add: { privacy: 5, security: 5 }, reason: 'it names your school' },
  { key: 'age', add: { privacy: 5 }, reason: 'it shows your age' },
];

// ── Detectors ────────────────────────────────────────────────────────────────

/**
 * Phone-like strings in any national format: optional +country code, then 7–15 digits
 * with common separators. Deliberately loose here — candidates are then filtered by
 * digit count and by `looksLikeDate`, and only counted as "your phone" on a digit match.
 */
const PHONE_CANDIDATE_RE = /(?<![\w.])\+?\(?\d{1,4}\)?(?:[\s.\-/]?\(?\d{2,5}\)?){1,5}(?![\w])/g;
/** Masked numbers such as "***-0199", "(512) ***-0199", "XXX-XXX-0199", "•••• 0199". */
const MASKED_PHONE_RE = /(?:[*xX•#]{2,}[\s.\-)]*)+(\d{2,4})(?!\d)/g;
const ISO_DATE_RE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/;
const DMY_DATE_RE = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/;
const YEAR_RANGE_RE = /^(?:19|20)\d{2}\s?[-/]\s?(?:19|20)\d{2}$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// Street addresses: "123 Main St", "12b Baker Street", "Hauptstraße 5", "14 rue de Rivoli",
// "Calle Mayor 3", or a PO box. A street-type word next to a house number is required —
// a bare city or ZIP code is not an address.
const STREET_WORD =
  '(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place|ter|terrace|pkwy|parkway|hwy|highway|cir|circle|sq|square|cres|crescent|close|row|trail|trl)';
const ADDRESS_RES = [
  new RegExp(`\\b\\d{1,6}[a-z]?\\s+(?:[\\w.'-]+\\s+){1,4}${STREET_WORD}\\b\\.?`, 'i'),
  /\b(?:rue|avenue|calle|via|avenida|rua|chemin|place)\s+(?:[\p{L}.'-]+\s+){0,4}[\p{L}.'-]+,?\s+\d{1,5}\b/iu,
  /\b\d{1,5},?\s+(?:rue|avenue|calle|via|avenida|rua|chemin|boulevard)\s+[\p{L}.'-]+/iu,
  /\b[\p{L}.'-]+(?:stra(?:ß|ss)e|strasse|str\.|weg|gasse|platz|laan|straat)\s+\d{1,5}[a-z]?\b/iu,
  /\bp\.?\s?o\.?\s+box\s+\d+/i,
];

const DATE_TOKEN =
  '(?:\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|(?:\\d{1,2}\\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?\\s+(?:\\d{1,2},?\\s+)?\\d{4})';
// A date only counts as a date of birth next to a birth keyword — a bare date in a
// snippet is usually a post/publication date.
const DOB_RE = new RegExp(
  `\\b(?:born(?:\\s+on)?|d\\.?o\\.?b\\.?|date of birth|birth\\s?date|birthday)\\b[^\\w\\n]{0,4}(?:is\\s+)?${DATE_TOKEN}`,
  'i',
);
const AGE_RE = /\b(?:age[ds]?\s*:?\s*\d{1,3}|\d{1,3}\s*(?:years?|yrs?)[\s-]old)\b/i;
const RELATIVES_RE = /\b(?:related to|relatives?|family members?|household members?|associated (?:persons?|people|with))\b/i;
/**
 * A government ID number visible in result text: a full or masked SSN pattern, or an ID
 * keyword immediately followed by a number. The bare words ("social security") are not
 * enough — articles about identity theft use them constantly.
 */
const GOV_ID_TEXT_RES = [
  /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/,
  /(?<![\w*•])(?:x{3}|\*{3}|•{3})-(?:x{2}|\*{2}|•{2})-\d{4}\b/i,
  /\b(?:ssn|social security (?:number|no\.?|#)|tax ?payer id(?:entification)? (?:number|no\.?)|itin|driver[’']?s licen[cs]e (?:number|no\.?|#)|passport (?:number|no\.?|#))\s*[:#]?\s*(?=[A-Za-z0-9*•-]*\d)[A-Za-z0-9*•][A-Za-z0-9*•-]{3,}/i,
];

const HEATED_RE = /\b(damn|idiot|hate[sd]?|stupid|screw (?:you|them|this)|wtf|sucks|moron|scam(?:mer)?|liar)\b/i;

/** Breach/paste exposed-data categories (provider labels such as HIBP data classes). */
const BREACH_CLASS_RULES: Array<{ test: RegExp; key: RiskIndicatorKey }> = [
  { test: /passwords?|credentials?|stealer.?log/i, key: 'password' },
  { test: /security (?:questions?|answers?)|secret (?:questions?|answers?)/i, key: 'security_qa' },
  // HIBP labels include "Social security numbers", "Government issued IDs", "Passport
  // numbers", "Driver's licenses", "National identity numbers", "Tax file numbers" and
  // "Taxation records"; matched case-insensitively, straight or curly apostrophe.
  {
    test: /social security|\bssns?\b|passports?|government.?issued|national (?:id|identity|insurance)|driver[’']?s?\s+licen[cs]es?|tax (?:ids?|file|numbers?|records?|returns?)|taxation|\bitins?\b/i,
    key: 'government_id',
  },
  { test: /credit ?cards?|debit ?cards?|payment|bank account|\biban\b/i, key: 'payment' },
  // The "physical" qualifier matters: a bare /address/ matches "Email addresses" and
  // "IP addresses", which nearly every breach lists.
  { test: /physical addresses?|home addresses?|postal addresses?|street addresses?/i, key: 'address' },
  { test: /dates? of birth|\bdob\b|birth ?dates?/i, key: 'dob' },
  { test: /phone numbers?|telephone numbers?|mobile numbers?/i, key: 'phone' },
];

const digitsOf = (s: string) => s.replace(/\D/g, '');

function looksLikeDate(candidate: string): boolean {
  const c = candidate.trim();
  return ISO_DATE_RE.test(c) || DMY_DATE_RE.test(c);
}

/** Digit groups that look phone-shaped but are not: dates, year ranges, IP addresses. */
function notAPhone(candidate: string): boolean {
  const c = candidate.trim();
  return looksLikeDate(c) || YEAR_RANGE_RE.test(c) || IPV4_RE.test(c);
}

/** Phone-like strings found in free text (digits only, 7–15 long; dates, year ranges and IPs excluded). */
export function phoneCandidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PHONE_CANDIDATE_RE)) {
    const raw = m[0];
    if (notAPhone(raw)) continue;
    const d = digitsOf(raw);
    // Needs a separator or a leading "+": a bare 7–15 digit run is usually an ID.
    if (d.length < 7 || d.length > 15) continue;
    if (!/[\s.\-/()+]/.test(raw.trim())) continue;
    out.push(d);
  }
  return out;
}

/** True when two digit strings are the same subscriber number (ignoring country/trunk prefix). */
function sameNumber(a: string, b: string): boolean {
  const n = Math.min(a.length, b.length, 10);
  if (n < 7) return false;
  return a.slice(-n) === b.slice(-n);
}

/**
 * Is one of the user's own numbers present in the text — in full (any formatting) or as
 * a masked tail ("***-0199", "(512) XXX-0199")? A masked tail needs ≥ 4 visible digits;
 * fewer is too weak to attribute.
 */
export function ownPhoneIn(text: string, knownPhones: string[]): boolean {
  const known = knownPhones.map(digitsOf).filter((d) => d.length >= 7);
  if (known.length === 0 || !text) return false;
  if (phoneCandidates(text).some((c) => known.some((k) => sameNumber(c, k)))) return true;
  for (const m of text.matchAll(MASKED_PHONE_RE)) {
    const tail = m[1]!;
    if (tail.length >= 4 && known.some((k) => k.endsWith(tail))) return true;
  }
  return false;
}

/** Is one of the user's own street lines present in the text (suffix/punctuation tolerant)? */
export function ownAddressIn(text: string, knownAddresses: string[]): boolean {
  return !!text && knownAddresses.some((a) => addressAppearsIn(a, text));
}

/** The §8 indicators detectable in this finding, in catalogue order. */
export function detectIndicators(input: RiskInput): RiskIndicatorKey[] {
  const text = input.text ?? '';
  const found = new Set<RiskIndicatorKey>();
  const has = (t: MatchedSignal['type']) => input.signals.some((s) => s.type === t);

  // Verified matched signals: match-verification already confirmed these values appear.
  const signalPhones = input.signals.filter((s) => s.type === 'phone_exact').map((s) => s.value);
  if (has('email_exact')) found.add('email');
  if (has('username_unique')) found.add('username');
  if (has('employer')) found.add('employer');
  if (has('school')) found.add('school');
  if (has('location_city')) found.add('city');

  // Phone: only "yours" when it matches one of the user's numbers (signal or content).
  if (signalPhones.length > 0 || ownPhoneIn(text, [...(input.knownPhones ?? []), ...signalPhones])) {
    found.add('phone');
  } else if (phoneCandidates(text).length > 0) {
    found.add('phone_unconfirmed');
  }

  const addressInText = ADDRESS_RES.some((re) => re.test(text));
  // One of the user's own street lines on a page that is not a record of that property:
  // a people-search listing, a web page, a forum post. That is the user's address exposed
  // next to their other details, which outranks "some street address is visible".
  const ownAddress =
    input.sourceType !== 'property_record' &&
    input.sourceType !== 'business_record' &&
    ownAddressIn(text, input.knownAddresses ?? []);
  if (ownAddress) found.add('own_address');
  else if (addressInText || has('address_exact')) found.add('address');
  if (GOV_ID_TEXT_RES.some((re) => re.test(text))) found.add('government_id');

  // Property / business records about the user's OWN property and business.
  if (input.sourceType === 'property_record' && has('name_full') && (has('address_exact') || addressInText)) {
    found.add('property_ownership');
  }
  if (input.sourceType === 'business_record') {
    if (has('name_full')) found.add('business_officer');
    if (has('address_exact') || ownAddressIn(text, input.knownAddresses ?? [])) {
      found.add('home_address_on_business_record');
    }
  }
  if (DOB_RE.test(text)) found.add('dob');
  else if (AGE_RE.test(text)) found.add('age');
  if (RELATIVES_RE.test(text)) found.add('relatives');
  if (HEATED_RE.test(text)) found.add('heated_language');

  // Breach / paste: the provider's exposed-data categories. Also read them back out of
  // the stored "Exposed data: …" snippet so a finding can be re-scored from what we kept.
  if (input.sourceType === 'breach' || input.sourceType === 'paste') {
    const classes = [...(input.breachDataClasses ?? [])];
    const m = /exposed data:\s*([^\n]*)/i.exec(text);
    if (m) classes.push(...m[1]!.split(/[,.;]/));
    for (const cls of classes) {
      for (const rule of BREACH_CLASS_RULES) if (rule.test.test(cls)) found.add(rule.key);
    }
    if (found.has('phone')) found.delete('phone_unconfirmed');
  }

  // NOTE: an email address visible in content that is not a verified signal is NOT
  // attributed to the user (it may be the site's own contact address), so it isn't scored.

  if (isUnnamedPropertyPage(input)) for (const k of UNNAMED_PROPERTY_IGNORES) found.delete(k);

  return INDICATORS.map((i) => i.key).filter((k) => found.has(k));
}

export function deriveRisk(input: RiskInput): RiskResult {
  const sub: Record<Dim, number> = {
    privacy: 0,
    security: 0,
    reputation: 0,
    employment: 0,
    family: 0,
    executive: 0, // minimal in MVP (§8)
  };
  const add = (w: Weights) => {
    for (const [dim, pts] of Object.entries(w) as Array<[Dim, number]>) sub[dim] += pts;
  };
  const reasons: string[] = [];

  const prior = isUnnamedPropertyPage(input) ? UNNAMED_PROPERTY_PRIOR : SOURCE_PRIOR[input.sourceType];
  if (prior) {
    add(prior.add);
    reasons.push(prior.reason);
  } else {
    add(DEFAULT_PRIOR);
  }

  const indicators = detectIndicators(input);
  for (const key of indicators) {
    const def = INDICATORS.find((i) => i.key === key)!;
    add(def.add);
    reasons.push(def.reason);
  }

  const scores: RiskSubScores = {
    privacy: clamp(sub.privacy),
    security: clamp(sub.security),
    reputation: clamp(sub.reputation),
    employment: clamp(sub.employment),
    family: clamp(sub.family),
    executive: clamp(sub.executive),
  };
  const overall = compositeRisk(scores);

  const band = riskBandFor(overall);
  const level = band === 'high' ? 'High' : band === 'moderate' ? 'Moderate' : 'Low';
  const explanation =
    reasons.length > 0
      ? `${level} risk — ${reasons.join('; ')}.`
      : `${level} risk — a public page mentions you, with no sensitive details detected.`;

  return { ...scores, overall, explanation, indicators };
}
