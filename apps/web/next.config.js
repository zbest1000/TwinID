/**
 * Next.js config. The web app shipped with no config and therefore no security
 * headers — no CSP, no clickjacking protection, no HSTS (audit F45). This adds a
 * baseline security-header policy applied to every response by `next start`.
 *
 * CSP note: script/style use 'unsafe-inline' because Next's hydration bootstrap and
 * framer-motion inject inline script/style and this app has no nonce middleware yet.
 * That is a pragmatic baseline (frame-ancestors, HSTS, nosniff, etc. are the big wins
 * here); tightening script-src to nonces is tracked as a follow-up.
 */

const apiOrigin = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const isDev = process.env.NODE_ENV !== 'production';

// Next.js DEV mode evaluates HMR/runtime code via eval(), which needs 'unsafe-eval'.
// Production (`next build` + `next start`) does NOT, so we keep prod strict — this is
// why the CSP must be dev-aware (caught by browser QA: dev hydration was blocked).
const scriptSrc = isDev
  ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
  : "script-src 'self' 'unsafe-inline'";

const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}`,
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // @twinid/shared ships TypeScript source (main: src/index.ts). The web app imports
  // only the dependency-free band definitions (`@twinid/shared/src/bands`), which
  // Next must transpile like first-party code.
  transpilePackages: ['@twinid/shared'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

module.exports = nextConfig;
