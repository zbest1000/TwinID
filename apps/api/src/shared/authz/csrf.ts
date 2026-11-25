/**
 * CSRF defence in depth — Origin/Referer verification for state-changing requests
 * (OWASP "verifying origin with standard headers"). Pure, so it is unit-tested; the
 * Fastify hook lives in plugin.ts.
 *
 * The primary defence is the SameSite=Lax, HttpOnly session cookie. That alone
 * leaves gaps: sibling subdomains are "same-site" (a takeover or XSS on any
 * *.twinid.example host could post to the API), older/embedded browsers ignore
 * SameSite, and Lax still sends cookies on top-level navigations. So, additionally:
 *
 *  - Safe methods (GET/HEAD/OPTIONS) are never checked (they must not change state).
 *  - Machine-to-machine webhooks are exempt: they carry no session cookie and are
 *    authenticated by their own secret/signature.
 *  - If an Origin header is present it must be a trusted web origin. `Origin: null`
 *    (sandboxed iframe, cross-origin redirect) is refused.
 *  - Otherwise, if a Referer is present its origin must be trusted.
 *  - If NEITHER header is present the request did not come from a modern browser
 *    form/fetch (browsers always send Origin on cross-origin and on non-GET
 *    same-origin requests). It is allowed when it carries no session cookie — there
 *    is no ambient authority to abuse — and, when it DOES carry the cookie, only if
 *    `requireOrigin` is off (dev/CI scripted clients such as the smoke test, curl).
 *    Production sets `requireOrigin`, so a cookie-bearing request with no origin
 *    information is refused.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Exact paths authenticated by a shared secret / provider signature, not a session. */
export const CSRF_EXEMPT_PATHS: readonly string[] = ['/webhooks/email/inbound', '/billing/webhook'];

export interface CsrfInput {
  method: string;
  /** Request URL path (a query string is ignored). */
  path: string;
  origin?: string;
  referer?: string;
  hasSessionCookie: boolean;
  trustedOrigins: readonly string[];
  requireOrigin: boolean;
}

export type CsrfVerdict = { ok: true } | { ok: false; reason: 'origin_mismatch' | 'referer_mismatch' | 'origin_missing' };

function originOf(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

export function csrfCheck(input: CsrfInput): CsrfVerdict {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return { ok: true };
  const path = input.path.split('?')[0]!.replace(/\/+$/, '') || '/';
  if (CSRF_EXEMPT_PATHS.includes(path)) return { ok: true };

  const trusted = new Set(input.trustedOrigins.map((o) => originOf(o)).filter(Boolean));

  if (input.origin !== undefined && input.origin !== '') {
    const o = originOf(input.origin); // "null" and garbage → null → mismatch
    return o && trusted.has(o) ? { ok: true } : { ok: false, reason: 'origin_mismatch' };
  }
  if (input.referer) {
    const r = originOf(input.referer);
    return r && trusted.has(r) ? { ok: true } : { ok: false, reason: 'referer_mismatch' };
  }
  if (input.hasSessionCookie && input.requireOrigin) return { ok: false, reason: 'origin_missing' };
  return { ok: true };
}
