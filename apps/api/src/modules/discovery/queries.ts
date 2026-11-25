import type { MatchedSignal } from '@twinid/shared';
import { fullName, normalizeEmail, normalizePhoneE164, phoneVariants, usernameVariants } from './normalize.js';

/**
 * Query generation (§7.1 step 2). Each query carries the signals it represents so a
 * resulting finding can be scored + explained ("matched on name + city").
 * `planWebSearches` turns the queries into the concrete list of web-search calls for
 * the consent categories the user granted.
 */

export interface QuerySpec {
  text: string;
  signals: MatchedSignal[];
  /**
   * Broad enough that re-running it with a topical hint word (see WEB_TOPICS) can
   * surface different pages. Narrow queries — exact email/phone, site:/filetype:
   * dorks — are NOT topical: adding a word to them only shrinks the same result set,
   * so a second paid call would buy nothing.
   */
  topical?: boolean;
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
    queries.push({ text: `"${name}"`, signals: [{ type: 'name_full', value: name }], topical: true });
    for (const city of p.cities) {
      queries.push({
        text: `"${name}" ${city}`,
        signals: [
          { type: 'name_full', value: name },
          { type: 'location_city', value: city },
        ],
        topical: true,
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
      topical: true,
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

  return dedupeByText(queries);
}

/** Drop queries whose text is identical — every one is a (possibly paid) provider call. */
function dedupeByText<T extends { text: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((q) => {
    const key = q.text.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The "forums" and "blogs" consent categories are NOT separate data sources. There is
 * no forum index or blog index behind them: they are the same general web search with
 * one extra word in the query to steer ranking toward that kind of page. The code and
 * every label say exactly that.
 */
export const WEB_TOPICS = {
  forums: { hint: 'forum', label: 'Web search (forum-related pages)' },
  blogs: { hint: 'blog', label: 'Web search (blog-related pages)' },
} as const;
export type WebTopic = keyof typeof WEB_TOPICS;

export const WEB_SEARCH_LABEL = 'Web search';

export interface WebSearch {
  /** The literal query sent to the search provider. */
  text: string;
  signals: MatchedSignal[];
  /** Consent category that authorised this call. */
  category: 'search_engines' | WebTopic;
  /** Topical hint word appended to the query, if any. */
  hint: string | null;
  /** Honest, user-visible description of what is being searched. */
  label: string;
}

/**
 * Every general web-search call a scan will make for the granted categories. Plain
 * queries run once under `search_engines`; `forums` / `blogs` add a hinted re-run of
 * the TOPICAL queries only (previously all queries ran three times over). Identical
 * query texts are collapsed so no call is paid for twice.
 */
export function planWebSearches(queries: QuerySpec[], granted: ReadonlySet<string>): WebSearch[] {
  const plan: WebSearch[] = [];
  if (granted.has('search_engines')) {
    for (const q of queries) {
      plan.push({
        text: q.text,
        signals: q.signals,
        category: 'search_engines',
        hint: null,
        label: WEB_SEARCH_LABEL,
      });
    }
  }
  for (const topic of Object.keys(WEB_TOPICS) as WebTopic[]) {
    if (!granted.has(topic)) continue;
    const { hint, label } = WEB_TOPICS[topic];
    for (const q of queries) {
      if (!q.topical) continue;
      plan.push({ text: `${q.text} ${hint}`, signals: q.signals, category: topic, hint, label });
    }
  }
  return dedupeByText(plan);
}

const FORUM_HOSTS = ['reddit.com', 'quora.com', 'stackexchange.com', 'stackoverflow.com', 'news.ycombinator.com'];
const BLOG_HOSTS = ['medium.com', 'substack.com', 'wordpress.com', 'blogspot.com', 'tumblr.com', 'ghost.io'];

function hostMatches(host: string, domains: string[]): boolean {
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * What kind of page a web-search RESULT actually is, judged from its URL — not from
 * the query that found it. A hinted query ("… forum") often returns ordinary pages;
 * those stay `search_engine`. Only a URL that really looks like a forum or blog is
 * labelled as one.
 */
export function classifyWebResult(url: string): 'forum' | 'blog' | 'search_engine' {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'search_engine';
  }
  const host = u.hostname.toLowerCase();
  const labels = host.split('.');
  const path = u.pathname.toLowerCase();
  if (
    hostMatches(host, FORUM_HOSTS) ||
    labels.some((l) => /^(forums?|community|discuss|discourse|boards?)$/.test(l)) ||
    /\/(forums?|threads?|topics?|viewtopic|showthread)(\/|\.|$)/.test(path)
  ) {
    return 'forum';
  }
  if (
    hostMatches(host, BLOG_HOSTS) ||
    labels.some((l) => /^blogs?$/.test(l)) ||
    /\/blogs?(\/|$)/.test(path)
  ) {
    return 'blog';
  }
  return 'search_engine';
}

/** Queries for a single phone number (used by the focused "who has my number" lookup). */
export function phoneQueries(e164: string): QuerySpec[] {
  const signal: MatchedSignal = { type: 'phone_exact', value: e164 };
  // Search the two human renderings brokers actually display (national + dashed).
  return phoneVariants(e164)
    .slice(0, 2)
    .map((v) => ({ text: `"${v}"`, signals: [signal] }));
}
