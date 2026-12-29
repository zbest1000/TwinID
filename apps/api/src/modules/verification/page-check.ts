import {
  containsWord,
  emailAppearsIn,
  nameAppearsIn,
  phoneAppearsIn,
  usernameAppearsIn,
} from '../discovery/normalize.js';

/**
 * Pure classification of a re-fetched page (no I/O — unit-tested). Deliberately
 * conservative about the one claim that matters, "verified removed": a missing
 * detail only counts as GONE when we have proof the page used to show it in its raw
 * HTML (a baseline) or we had already recorded the removal. Otherwise a
 * JavaScript-rendered page, a bot-challenge page or a login wall — none of which
 * contain the details either — would be reported as a successful removal.
 */

export interface Identifier {
  type: string; // email | phone | username | name
  value: string;
}

export interface CheckResult {
  status: 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present';
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  searchSnippetPresent: boolean | null;
  /**
   * Why: http_gone | details_absent_after_baseline | still_absent | details_present |
   * no_baseline | no_identifiers | bot_challenge | truncated | not_html | redirect |
   * http_error | blocked_url | unreachable | simulated
   */
  reason: string;
}

export interface FetchedPage {
  status: number;
  contentType: string;
  body: string;
  truncated: boolean;
}

const BOT_CHALLENGE =
  /captcha|verify (?:that )?you(?:'| a)?re (?:a )?human|are you a robot|just a moment\.\.\.|checking your browser|unusual traffic|access denied|request blocked|enable javascript|attention required/i;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&commat;': '@',
  '&period;': '.',
};

/** Visible-ish text: drop script/style, turn tags into spaces, decode common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d{1,7});/g, (_, n: string) => safeCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, n: string) => safeCodePoint(parseInt(n, 16)))
    .replace(/&[a-z]+;|&#39;/gi, (m) => ENTITIES[m.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ');
}

function safeCodePoint(n: number): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return ' ';
  }
}

function identifierPresent(id: Identifier, text: string): boolean {
  switch (id.type) {
    case 'email':
      return emailAppearsIn(id.value, text);
    case 'phone':
      return phoneAppearsIn(id.value, text);
    case 'username':
      return usernameAppearsIn(id.value, text);
    case 'name':
      return nameAppearsIn(id.value, text);
    default:
      return containsWord(text, id.value);
  }
}

export function classifyPage(
  page: FetchedPage,
  ctx: { identifiers: Identifier[]; snippet: string | null; wasRemoved: boolean; hasBaseline: boolean },
): CheckResult {
  const unverifiable = (reason: string, present: boolean | null = null): CheckResult => ({
    status: 'unverifiable',
    httpStatus: page.status,
    identifyingTextPresent: present,
    searchSnippetPresent: null,
    reason,
  });

  // The page itself is gone — the strongest signal there is.
  if (page.status === 404 || page.status === 410) {
    return {
      status: 'verified_removed',
      httpStatus: page.status,
      identifyingTextPresent: false,
      searchSnippetPresent: false,
      reason: 'http_gone',
    };
  }
  // Redirects are never followed (SSRF); a moved page proves nothing either way.
  if (page.status >= 300 && page.status < 400) return unverifiable('redirect');
  // 401/403/429/5xx…: blocked or broken — not evidence of removal.
  if (page.status < 200 || page.status >= 300) return unverifiable('http_error');

  const identifiers = ctx.identifiers.filter((i) => i.value.trim());
  if (identifiers.length === 0) return unverifiable('no_identifiers');

  // Match against both the raw markup (mailto:/tel: attributes) and the visible text.
  const text = htmlToText(page.body);
  const present = identifiers.some((i) => identifierPresent(i, text) || identifierPresent(i, page.body));
  const snippetProbe = ctx.snippet?.trim().toLowerCase().slice(0, 40) ?? '';
  const snippetPresent = snippetProbe.length >= 12 ? text.toLowerCase().includes(snippetProbe) : null;

  if (present) {
    return {
      status: ctx.wasRemoved ? 'reappeared' : 'still_present',
      httpStatus: page.status,
      identifyingTextPresent: true,
      searchSnippetPresent: snippetPresent,
      reason: 'details_present',
    };
  }

  // Details not found. Only now do the reasons we might simply not be SEEING them matter.
  if (BOT_CHALLENGE.test(text.slice(0, 20_000))) return unverifiable('bot_challenge', false);
  if (page.truncated) return unverifiable('truncated', false); // they could be past the byte cap
  if (page.contentType && !/html|text\/plain|xml/i.test(page.contentType)) return unverifiable('not_html', false);

  if (ctx.hasBaseline || ctx.wasRemoved) {
    return {
      status: 'verified_removed',
      httpStatus: page.status,
      identifyingTextPresent: false,
      searchSnippetPresent: snippetPresent,
      reason: ctx.hasBaseline ? 'details_absent_after_baseline' : 'still_absent',
    };
  }
  // We never saw the details in this page's HTML, so their absence proves nothing.
  return unverifiable('no_baseline', false);
}
