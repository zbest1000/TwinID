import type { OptOutMethod } from '../schema/_shared.js';
import type { BrokerFact, FactSet } from './facts.js';
import { decodeCfEmail, extractEmails, firstUrl, hostKey, isPersonalAddress, nameKey, originOf, urlKey } from './normalize.js';

/**
 * Reads the IntelTechniques Data Removal Workbook page and keeps FACTS only: names,
 * URLs, contact addresses, and a method / requirement classification.
 *
 * The page is copyrighted. Its notes and introduction are read in memory to classify an
 * entry and are never returned, stored, logged or shown; TwinID writes its own
 * instructions. Its suggestion to answer ID requests with a made-up photo is not adopted.
 */

export const WORKBOOK_URL = 'https://inteltechniques.com/workbook';
export const WORKBOOK_CREDIT = 'IntelTechniques Data Removal Workbook';

const LABELS = ['Service', 'Website', 'Removal Link', 'Privacy Policy', 'Contact', 'Requirements', 'Notes'] as const;
type Label = (typeof LABELS)[number];
export type RawEntry = Record<Label, string>;
const LABEL_RE = new RegExp(`^(${LABELS.join('|')})\\s*:\\s*(.*)$`, 'i');
const canonical = (s: string) => LABELS.find((l) => l.toLowerCase() === s.toLowerCase())!;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
const decodeEntities = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, named) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    if (code !== null) return code === 160 ? ' ' : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    return ENTITIES[String(named).toLowerCase()] ?? m;
  });

/** The page as lines of visible text (a plain-text copy passes through unchanged). */
export function pageLines(input: string): string[] {
  const text = /<\w+[^>]*>/.test(input)
    ? decodeEntities(
        input
          .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/<(a|span)\b[^>]*data-cfemail="([0-9a-f]+)"[^>]*>[\s\S]*?<\/\1>/gi, (_m, _t, hex) => decodeCfEmail(hex) ?? '')
          .replace(/<br\s*\/?>|<\/(?:p|div|li|h\d|tr)>/gi, '\n')
          .replace(/<[^>]+>/g, ''),
      )
    : input;
  return text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
}

/**
 * Label / value lines → raw entries. A value may sit on the line(s) after its label. An
 * entry starts at "Service:"; notes end at the first blank line, so whatever follows the
 * last entry on the page never leaks into it.
 */
export function parseEntries(input: string): RawEntry[] {
  const entries: RawEntry[] = [];
  let current: RawEntry | null = null;
  let label: Label | null = null;
  for (const line of pageLines(input)) {
    const m = LABEL_RE.exec(line);
    if (m) {
      label = canonical(m[1]!);
      if (label === 'Service') {
        current = { Service: '', Website: '', 'Removal Link': '', 'Privacy Policy': '', Contact: '', Requirements: '', Notes: '' };
        entries.push(current);
      }
      if (current) current[label] = m[2]!;
    } else if (!line) {
      if (label === 'Notes' && current?.Notes) label = null;
    } else if (current && label) {
      current[label] = `${current[label]} ${line}`.trim();
    }
  }
  return entries.filter((e) => e.Service.trim());
}

// ── Classification ────────────────────────────────────────────────────────────

/** true when the text says so, null when it does not — silence is "unknown", not "no". */
const says = (re: RegExp, text: string): true | null => (re.test(text) ? true : null);

export interface Classification {
  optOutMethod: OptOutMethod;
  requiresEmailVerification: boolean | null;
  requiresPhoneVerification: boolean | null;
  requiresId: boolean | null;
  requiresAccount: boolean | null;
  requiresListingUrl: boolean | null;
  optOutOnListing: boolean;
}

/** Method + requirement flags from an entry's Requirements / Notes / link words. */
export function classify(
  e: Pick<RawEntry, 'Requirements' | 'Notes' | 'Removal Link'>,
  has: { link: boolean; email: boolean; contactUrl: boolean },
): Classification {
  const req = e.Requirements;
  const text = `${req} ${e.Notes}`;
  const linkWords = has.link ? '' : e['Removal Link'];

  const online = /\bonline\b/i.test(req);
  const email = /\bemail\b(?!\s+(?:verification|confirmation))/i.test(req);
  // The remove control lives on the listing page itself.
  const optOutOnListing =
    !has.link &&
    (/\b(?:embedded|highlight|result page|on (?:the|each) (?:page|listing))/i.test(linkWords) ||
      /\bselect (?:your )?profile\b|\bremove listing\b/i.test(e.Notes));
  const accountNeeded = /\bsign ?up\b|\bcreate an? account\b|\baccount creation\b|\bdelete my account\b/i.test(
    `${text} ${e['Removal Link'].replace(/-/g, ' ')}`,
  );

  let optOutMethod: OptOutMethod;
  if (/\bfax\b|\bpostal\b|\bby mail\b/i.test(req)) optOutMethod = 'mail';
  else if (/\bphone\b|\bcall\b/i.test(req) && !online && !email) optOutMethod = 'phone';
  else if (email && (online || optOutOnListing)) optOutMethod = 'online_and_email';
  else if (email) optOutMethod = has.link ? 'online_and_email' : 'email';
  else if (online) optOutMethod = accountNeeded ? 'account_required' : 'online_form';
  else optOutMethod = 'none_known';

  // "Email" with no address but a contact page is, in practice, a web form.
  if (optOutMethod === 'email' && !has.email && has.contactUrl) optOutMethod = 'online_form';
  // An online route we have neither a link, a listing control nor a contact page for.
  if (optOutMethod === 'online_form' && !has.link && !optOutOnListing && !has.contactUrl && has.email) {
    optOutMethod = 'email';
  }

  return {
    optOutMethod,
    requiresEmailVerification: says(/\bemail (?:verification|confirmation)\b/i, text),
    requiresPhoneVerification: says(/\bphone verification\b|\bwill call\b|\ba PIN\b/i, text),
    requiresId: says(/\b(?:photo id|driver'?s licen[cs]e|copy of (?:your |an )?id|government id|upload (?:\w+ )?documents?)\b/i, text),
    requiresAccount: accountNeeded ? true : null,
    requiresListingUrl:
      says(/\burl of the (?:entry|listing|record)\b|\bfull url\b|\bselect your profile and submit\b|\blocate profile\b/i, text),
    optOutOnListing,
  };
}

// ── Facts ─────────────────────────────────────────────────────────────────────

/**
 * Family links. An entry whose removal link lives on another entry's site ("411" →
 * whitepages.com) or that says "See Intelius" is handled by that other entry. When
 * several entries share one identical link on a site that is not in the list, the first
 * of them stands for the group.
 */
export function detectFamilies(facts: BrokerFact[], seeAlso: Map<string, string> = new Map()): Map<string, string> {
  const byHost = new Map<string, string>();
  for (const f of facts) {
    const h = hostKey(f.baseUrl);
    if (h && !byHost.has(h)) byHost.set(h, f.key);
  }
  const byKey = new Map(facts.map((f) => [f.key, f]));
  const parents = new Map<string, string>();
  const sharedLink = new Map<string, string>();

  for (const f of facts) {
    const named = seeAlso.get(f.key);
    if (named && named !== f.key && byKey.has(named)) {
      parents.set(f.key, named);
      continue;
    }
    const own = hostKey(f.baseUrl);
    const link = hostKey(f.optOutUrl);
    if (!link || !own || link === own || link.endsWith(`.${own}`)) continue;
    // Walk up: infospace.intelius.com → intelius.com.
    let head: string | undefined;
    for (let h = link; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) {
      head = byHost.get(h);
      if (head) break;
    }
    if (!head) {
      const k = urlKey(f.optOutUrl)!;
      head = sharedLink.get(k);
      if (!head) sharedLink.set(k, f.key);
    }
    if (head && head !== f.key) parents.set(f.key, head);
  }
  // Drop anything that would form a loop.
  for (const [child] of parents) {
    const seen = new Set([child]);
    for (let p = parents.get(child); p; p = parents.get(p)) {
      if (seen.has(p)) {
        parents.delete(child);
        break;
      }
      seen.add(p);
    }
  }
  return parents;
}

/** Raw entries → facts. Nothing from Notes survives except the classification. */
export function toFacts(entries: RawEntry[]): BrokerFact[] {
  const facts: BrokerFact[] = [];
  const seeAlso = new Map<string, string>();
  const used = new Set<string>();
  for (const e of entries) {
    const name = e.Service.replace(/[’‘]/g, "'").trim();
    const key = nameKey(name);
    if (!key || used.has(key)) continue;
    used.add(key);
    const optOutUrl = firstUrl(e['Removal Link']);
    const contactEmails = extractEmails(e.Contact).filter((a) => !isPersonalAddress(a));
    const contactUrl = firstUrl(e.Contact);
    const see = /^see\s+(.+)$/i.exec(e['Removal Link']);
    if (see) seeAlso.set(key, nameKey(see[1]!));
    facts.push({
      key,
      name,
      baseUrl: originOf(e.Website),
      optOutUrl,
      privacyPolicyUrl: firstUrl(e['Privacy Policy']),
      contactEmails,
      contactUrl,
      ...classify(e, { link: !!optOutUrl, email: contactEmails.length > 0, contactUrl: !!contactUrl }),
      parentKey: null,
    });
  }
  const byKey = new Map(facts.map((f) => [f.key, f]));
  for (const [child, parent] of detectFamilies(facts, seeAlso)) {
    const f = byKey.get(child)!;
    f.parentKey = parent;
    f.optOutMethod = 'parent_handles';
    f.optOutUrl ??= byKey.get(parent)!.optOutUrl ?? null;
  }
  return facts;
}

export function parseWorkbook(input: string, meta: { sourceUrl: string; retrievedAt?: string }): FactSet {
  const facts = toFacts(parseEntries(input));
  // A layout change must fail loudly, never read as "every broker was removed".
  if (facts.length === 0 || facts.filter((f) => f.baseUrl).length < facts.length / 2) {
    throw new Error('The workbook page did not parse: its layout may have changed. Nothing was imported.');
  }
  const updated = /\(\s*Updated\s+([A-Z][a-z]+ \d{4})\s*\)/.exec(pageLines(input).join('\n'))?.[1] ?? null;
  return {
    origin: 'workbook',
    sourceUrl: meta.sourceUrl,
    sourceLabel: updated,
    retrievedAt: meta.retrievedAt ?? new Date().toISOString(),
    facts,
  };
}

const MAX_BYTES = 3_000_000;

/** Fetch and parse the live page. The URL is operator configuration, never user input. */
export async function fetchWorkbook(url: string = WORKBOOK_URL): Promise<FactSet> {
  const res = await fetch(url, {
    headers: { 'user-agent': 'TwinID-Directory/1.0', accept: 'text/html' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`The workbook page answered HTTP ${res.status}.`);
  const html = await res.text();
  if (html.length > MAX_BYTES) throw new Error('The workbook page is unexpectedly large.');
  return parseWorkbook(html, { sourceUrl: url });
}
