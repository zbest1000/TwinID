import type { MatchedSignal } from '@twinid/shared';
import { fullName, normalizeEmail, normalizePhoneE164, phoneVariants, usernameVariants } from './normalize.js';

/**
 * Query generation (§7.1 step 2). Each query carries the signals it represents so a
 * resulting finding can be scored + explained ("matched on name + city"). Category-
 * agnostic: the discovery service decides which consented sources each query runs
 * against (search engines, forums w/ site filters, etc.).
 */

export interface QuerySpec {
  text: string;
  signals: MatchedSignal[];
}

export interface SignalProfile {
  fullName: string | null;
  emails: string[];
  usernames: string[];
  phones: string[]; // E.164
  cities: string[];
  employers: string[];
  schools: string[];
}

// Keep query fan-out bounded (BATCH_PROCESSING spirit): cap multi-valued signals.
const MAX_PER_FIELD = 3;

export function buildProfile(input: {
  firstName?: string | null;
  lastName?: string | null;
  emails?: string[];
  usernames?: string[];
  phones?: string[];
  cities?: string[];
  employers?: string[];
  schools?: string[];
}): SignalProfile {
  const take = (xs: string[] | undefined) =>
    Array.from(new Set((xs ?? []).map((x) => x.trim()).filter(Boolean))).slice(0, MAX_PER_FIELD);
  return {
    fullName: fullName(input.firstName, input.lastName),
    emails: take(input.emails).map(normalizeEmail),
    usernames: take(input.usernames).flatMap(usernameVariants).slice(0, MAX_PER_FIELD),
    phones: Array.from(
      new Set((input.phones ?? []).map((p) => normalizePhoneE164(p)).filter((p): p is string => Boolean(p))),
    ).slice(0, MAX_PER_FIELD),
    cities: take(input.cities),
    employers: take(input.employers),
    schools: take(input.schools),
  };
}

export function generateQueries(p: SignalProfile): QuerySpec[] {
  const queries: QuerySpec[] = [];
  const name = p.fullName;

  if (name) {
    queries.push({ text: `"${name}"`, signals: [{ type: 'name_full', value: name }] });
    for (const city of p.cities) {
      queries.push({
        text: `"${name}" ${city}`,
        signals: [
          { type: 'name_full', value: name },
          { type: 'location_city', value: city },
        ],
      });
    }
    for (const employer of p.employers) {
      queries.push({
        text: `"${name}" "${employer}"`,
        signals: [
          { type: 'name_full', value: name },
          { type: 'employer', value: employer },
        ],
      });
    }
    for (const school of p.schools) {
      queries.push({
        text: `"${name}" "${school}"`,
        signals: [
          { type: 'name_full', value: name },
          { type: 'school', value: school },
        ],
      });
    }
    queries.push({ text: `"${name}" resume`, signals: [{ type: 'name_full', value: name }] });
    // Google-dork (OSINT technique): surface published documents that leak personal data.
    queries.push({
      text: `"${name}" (filetype:pdf OR filetype:docx OR filetype:xlsx)`,
      signals: [{ type: 'name_full', value: name }],
    });
  }

  for (const email of p.emails) {
    queries.push({ text: `"${email}"`, signals: [{ type: 'email_exact', value: email }] });
    // Dork: paste-site exposure (run via the search API, never by crawling those sites).
    queries.push({
      text: `"${email}" (site:pastebin.com OR site:rentry.co OR site:dpaste.com)`,
      signals: [{ type: 'email_exact', value: email }],
    });
  }
  for (const username of p.usernames) {
    queries.push({
      text: `"${username}"`,
      signals: [{ type: 'username_unique', value: username }],
    });
    // Dork: public profiles on dev/social platforms tied to the handle.
    queries.push({
      text: `"${username}" (site:github.com OR site:reddit.com OR site:keybase.io)`,
      signals: [{ type: 'username_unique', value: username }],
    });
  }

  for (const phone of p.phones) {
    queries.push(...phoneQueries(phone));
  }

  return queries;
}

/** Queries for a single phone number (used by the focused "who has my number" lookup). */
export function phoneQueries(e164: string): QuerySpec[] {
  const signal: MatchedSignal = { type: 'phone_exact', value: e164 };
  // Search the two human renderings brokers actually display (national + dashed).
  return phoneVariants(e164)
    .slice(0, 2)
    .map((v) => ({ text: `"${v}"`, signals: [signal] }));
}
