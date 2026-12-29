/**
 * Typed application configuration. Reads from the environment once at import.
 * Secrets must come from the environment / a managed secret store, never code (§12).
 */

import { assertProductionProviders } from './shared/providers/production-guard.js';

function str(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${name}`);
  return v;
}

// Fail fast in production if a critical secret is left at its dev default.
if (process.env.NODE_ENV === 'production') {
  for (const required of ['INBOUND_WEBHOOK_SECRET', 'SESSION_SECRET', 'AUDIT_HMAC_KEY']) {
    if (!process.env[required]) throw new Error(`${required} must be set in production.`);
  }
}

/** Env var treated as unset when blank (`.env` files often ship `SEARCH_PROVIDER=`). */
function set(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (Number.isNaN(n)) throw new Error(`Env var ${name} must be a number`);
  return n;
}

/**
 * Trust-proxy setting for Fastify. A bare `true` trusts any client-supplied
 * X-Forwarded-For, which lets a caller spoof req.ip and bypass IP-keyed rate
 * limits (audit F16). Trust only the proxies in front of us, by address.
 * Fastify >= 5.12.1 ignores a numeric hop count (it fails closed, GHSA-3m5p-2c4r-xxw2),
 * so TRUST_PROXY is a comma-separated IP/CIDR list of the load balancer(s), or a
 * proxy-addr preset ('loopback', 'linklocal', 'uniquelocal'). Default in production:
 * 'uniquelocal' (a private-network LB); false in dev (socket address is authoritative).
 */
function trustProxyValue(): string | boolean {
  const raw = process.env.TRUST_PROXY?.trim();
  if (raw !== undefined && raw !== '') {
    if (/^\d+$/.test(raw) || raw === 'true') {
      throw new Error(
        'TRUST_PROXY must be the proxy IP/CIDR list (e.g. "uniquelocal" or "10.0.0.0/8"); hop counts and "true" are not supported.',
      );
    }
    return raw;
  }
  return process.env.NODE_ENV === 'production' ? 'uniquelocal' : false;
}

// Secure cookies: production defaults to secure; any internet-facing non-prod
// env (e.g. staging over TLS) sets COOKIE_SECURE=true explicitly (audit F57/F60).
// Local HTTP dev/smoke keeps secure off so the session cookie round-trips.
function cookieSecure(): boolean {
  const raw = process.env.COOKIE_SECURE;
  if (raw !== undefined && raw !== '') return raw === 'true' || raw === '1';
  return process.env.NODE_ENV === 'production';
}

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: num('PORT', 4000),
  trustProxy: trustProxyValue(),

  // Signs the session cookie; prod fail-fast above guarantees a real value there.
  sessionSecret: str('SESSION_SECRET', 'dev-only-secret'),

  // Cookies are Secure by default on any non-local deployment (audit F57/F60).
  cookie: {
    name: 'twinid_session',
    secure: cookieSecure(),
    sampleMaxAgeSeconds: num('SESSION_TTL_SECONDS', 60 * 60 * 24 * 14), // 14 days
  },

  webauthn: {
    rpId: str('WEBAUTHN_RP_ID', 'localhost'),
    rpName: str('WEBAUTHN_RP_NAME', 'TwinID'),
    origin: str('WEBAUTHN_ORIGIN', 'http://localhost:3000'),
  },

  allowedSignupCountries: (process.env.ALLOWED_SIGNUP_COUNTRIES ?? 'US')
    .split(',')
    .map((c) => c.trim().toUpperCase()),

  // Used to build verification / reset links in emails.
  webBaseUrl: str('WEB_BASE_URL', 'http://localhost:3000'),

  tokenTtl: {
    emailVerificationSeconds: num('EMAIL_VERIFY_TTL_SECONDS', 60 * 60 * 24), // 24h
    passwordResetSeconds: num('PASSWORD_RESET_TTL_SECONDS', 60 * 60), // 1h
    webauthnChallengeSeconds: num('WEBAUTHN_CHALLENGE_TTL_SECONDS', 60 * 5), // 5m
  },

  // Agent-assisted removal (TwinID submits on the user's behalf; see DECISION doc).
  removal: {
    agentFrom: process.env.REMOVAL_AGENT_FROM ?? 'agent@twinid.example',
    // Per-action reply alias: removals+{token}@<replyDomain> routes broker responses
    // to POST /webhooks/email/inbound, which links them back to the request.
    replyDomain: process.env.REMOVAL_REPLY_DOMAIN ?? 'reply.twinid.example',
    inboundSecret: process.env.INBOUND_WEBHOOK_SECRET ?? 'dev-inbound-secret',
    // Safe-by-default gate for acting as the user's legal agent (audit F16/§3 override,
    // see analysis/DECISION_auto_submission.md). Production requires explicit opt-in
    // AFTER legal sign-off; dev/CI default ON so the flow is exercisable with the mock
    // email provider. When OFF, /removal/submit refuses and the user sends the template.
    // Days a broker has to answer before a request counts as overdue. Default 45 (the
    // CCPA/CPRA window most US state laws mirror); per-jurisdiction overrides live in
    // modules/removal/removal-status.ts.
    responseWindowDays: num('REMOVAL_RESPONSE_WINDOW_DAYS', 45),
    // A claim stuck in 'submitting' longer than this is treated as a crashed send and
    // handled by reapStuckSubmissions() (modules/removal/removal.service.ts).
    stuckSubmissionMinutes: num('REMOVAL_STUCK_SUBMISSION_MINUTES', 10),
    agentSubmissionEnabled: process.env.REMOVAL_AGENT_SUBMISSION_ENABLED
      ? process.env.REMOVAL_AGENT_SUBMISSION_ENABLED === 'true'
      : process.env.NODE_ENV !== 'production',
    // True only when the flag was explicitly set to 'true' (production's only way on).
    agentSubmissionExplicitOptIn: process.env.REMOVAL_AGENT_SUBMISSION_ENABLED === 'true',
  },

  // Capability flags (GET /features, shared/features.ts). FEATURES_SIMULATE_PRODUCTION=true
  // is a DEV-ONLY preview: /features (and the guards that read it) report what production
  // would offer for this config, so "Coming soon" states can be seen locally. It can only
  // turn capabilities OFF and is ignored in production.
  features: {
    simulateProduction:
      process.env.NODE_ENV !== 'production' && process.env.FEATURES_SIMULATE_PRODUCTION === 'true',
  },

  // CSRF defence in depth (shared/authz/plugin.ts): state-changing requests must carry
  // an Origin/Referer matching the web origin. `requireOrigin` (default: production)
  // additionally rejects cookie-bearing requests that carry NEITHER header; off in
  // dev/CI so scripted clients (smoke, curl) that replay a cookie keep working.
  csrf: {
    trustedOrigins: [
      process.env.WEB_BASE_URL ?? 'http://localhost:3000',
      ...(process.env.CSRF_TRUSTED_ORIGINS ?? '').split(','),
    ]
      .map((o) => o.trim())
      .filter(Boolean),
    requireOrigin: process.env.CSRF_REQUIRE_ORIGIN
      ? process.env.CSRF_REQUIRE_ORIGIN === 'true'
      : process.env.NODE_ENV === 'production',
  },

  // Verification re-check fetch limits (modules/verification).
  verification: {
    timeoutMs: num('VERIFY_TIMEOUT_MS', 8000),
    maxBytes: num('VERIFY_MAX_BYTES', 2_000_000),
  },

  providers: {
    // Search auto-selects the COMMERCIAL provider when its key is present (SerpAPI or
    // Brave), so dropping in a key is all it takes to go live. An explicit
    // SEARCH_PROVIDER always wins (e.g. 'duckduckgo' for keyless real results, or
    // 'mock' for CI/tests). No key + no override → mock (deterministic, offline).
    search:
      set('SEARCH_PROVIDER') ??
      (process.env.SERPAPI_KEY ? 'serpapi' : process.env.BRAVE_API_KEY || process.env.BRAVE_SEARCH_API_KEY ? 'brave' : 'mock'),
    // 'html-snapshot' stores the page's HTML via the SSRF-safe fetcher; 'none' captures
    // nothing (and says so); 'mock' invents a storage URL — dev/CI only.
    screenshot: set('SCREENSHOT_PROVIDER') ?? 'mock',
    // Breach auto-selects real HIBP when a commercial key is present.
    breach:
      set('BREACH_PROVIDER') ??
      (process.env.HIBP_API_KEY && process.env.HIBP_API_KEY !== 'CHANGE_ME' ? 'hibp' : 'mock'),
    // Pastes reuse the HIBP commercial key; the free test key 401s on pasteAccount, so this
    // only goes live with a real key (else NoopPasteProvider → no paste findings).
    paste:
      set('PASTE_PROVIDER') ??
      (process.env.HIBP_API_KEY && process.env.HIBP_API_KEY !== 'CHANGE_ME' ? 'hibp' : 'mock'),
    // Email auto-selects a real HTTPS adapter when its credential is present
    // (providers/email-http.ts). No key + no override → mock (dev/CI only: it logs the
    // message and keeps it in memory; production refuses to start on it).
    email:
      set('EMAIL_PROVIDER') ??
      (process.env.POSTMARK_SERVER_TOKEN
        ? 'postmark'
        : process.env.RESEND_API_KEY
          ? 'resend'
          : 'mock'),
    emailFrom: process.env.EMAIL_FROM ?? 'alerts@twinid.example',
    // Account-registration discovery (email → registered services). 'holehe' shells out
    // to the open-source CLI and is DEV-REAL only (needs Python + holehe installed);
    // 'emailrep' is pure HTTPS; 'none' switches the feature off (reports nothing);
    // default → deterministic mock for dev/CI (refused in production: it fabricates hits).
    account: set('ACCOUNT_PROVIDER') ?? 'mock',
    holehePath: process.env.HOLEHE_PATH || 'holehe',
  },

  // Discovery cost controls. A full scan makes one search call per broker.
  // DISCOVERY_BROKER_SCOPE=all (default) searches every broker in the directory (~190);
  // =enabled searches only those with `scan_enabled` (the curated + top-priority ~36).
  // DISCOVERY_MAX_BROKERS caps the number, highest priority first (default 200; 0 = no cap).
  // The directory also holds the ~500 California-registered brokers; most have no public
  // per-person pages, so they are matched by domain rather than searched one by one.
  // Web results are also matched against the whole directory by domain at no extra cost.
  discovery: {
    brokerScope: (set('DISCOVERY_BROKER_SCOPE') ?? 'all') === 'enabled' ? ('enabled' as const) : ('all' as const),
    resultsPerQuery: num('DISCOVERY_RESULTS_PER_QUERY', 20),
    resultsPerBroker: num('DISCOVERY_RESULTS_PER_BROKER', 5),
    maxBrokersPerScan: num('DISCOVERY_MAX_BROKERS', 200),
    // Full scans one identity may start per rolling 24h (user-triggered only; 0 = unlimited).
    maxScansPerDay: num('DISCOVERY_MAX_SCANS_PER_DAY', 20),
    // A queued/running job with no heartbeat for this long is treated as crashed.
    staleJobMinutes: num('DISCOVERY_STALE_JOB_MINUTES', 15),
  },

  // Broker directory upkeep (modules/directory, docs/BROKER_DIRECTORY.md).
  directory: {
    // How often each opt-out page is looked at, and how long a verification stays fresh.
    checkIntervalDays: num('DIRECTORY_CHECK_INTERVAL_DAYS', 7),
    staleDays: num('DIRECTORY_STALE_DAYS', 90),
    // Real failures (HTTP errors, never network-policy ones) in a row before 'broken'.
    brokenAfterFailures: num('DIRECTORY_BROKEN_AFTER_FAILURES', 3),
    // Pages per sweep tick, and the minimum gap between two requests to one host.
    sweepBatch: num('DIRECTORY_SWEEP_BATCH', 25),
    hostDelayMs: num('DIRECTORY_HOST_DELAY_MS', 5_000),
    timeoutMs: num('DIRECTORY_CHECK_TIMEOUT_MS', 10_000),
    // Staff address that gets one email when a sweep flags links. Unset = admin badge only.
    alertEmail: set('DIRECTORY_ALERT_EMAIL'),
    // The reference page "Re-import from workbook" reads. Operator config, never user input.
    workbookUrl: set('WORKBOOK_URL'),
  },

  // Object storage (§4). When S3_ENDPOINT is set, use S3/MinIO; otherwise the mock
  // in-memory store (dev/CI/tests). Same interface either way.
  storage: {
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: process.env.S3_REGION ?? 'us-east-1',
    bucket: process.env.S3_BUCKET ?? 'twinid-evidence',
    accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
  },

  // Background jobs (§11). 'inline' runs work in-process (dev/CI/tests — no Redis);
  // 'redis' enqueues to BullMQ and a separate `worker` process consumes + schedules.
  jobs: {
    mode: (process.env.JOBS_MODE === 'redis' ? 'redis' : 'inline') as 'inline' | 'redis',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    // How often the worker sweeps for due monitoring rules / expired deletions /
    // source health.
    monitoringSweepMs: num('MONITORING_SWEEP_MS', 60 * 60 * 1000), // hourly
    purgeSweepMs: num('PURGE_SWEEP_MS', 24 * 60 * 60 * 1000), // daily
    healthSweepMs: num('HEALTH_SWEEP_MS', 6 * 60 * 60 * 1000), // every 6h
    directorySweepMs: num('DIRECTORY_SWEEP_MS', 60 * 60 * 1000), // hourly tick; each page weekly
    digestSweepMs: num('DIGEST_SWEEP_MS', 60 * 60 * 1000), // hourly; sends at most 1/user/week
    relistSweepMs: num('RELIST_SWEEP_MS', 6 * 60 * 60 * 1000), // every 6h
    // Stuck 'submitting' removal claims (removal.service.reapStuckSubmissions).
    removalReapSweepMs: num('REMOVAL_REAP_SWEEP_MS', 5 * 60 * 1000), // every 5 min
    // Re-listing detector: re-verify each removed finding this often.
    relistCheckIntervalDays: num('RELIST_CHECK_INTERVAL_DAYS', 30),
    // Max rules / findings one sweep tick handles (inline mode runs them sequentially
    // in the API process, so keep it small; redis fans monitoring out per rule).
    inlineSweepBatch: num('INLINE_SWEEP_BATCH', 5),
    redisSweepBatch: num('REDIS_SWEEP_BATCH', 500),
    // In-process scheduler for JOBS_MODE=inline (no worker). INLINE_SCHEDULER=false disables.
    inlineScheduler: process.env.INLINE_SCHEDULER !== 'false',
  },
} as const;

// Production must never run on mock / in-memory providers (fabricated findings,
// silently dropped emails, lost evidence). Fail at load so BOTH the API and the worker
// refuse to start, with an error naming each offending env var.
if (config.isProd) {
  assertProductionProviders(config.providers, process.env);
}
