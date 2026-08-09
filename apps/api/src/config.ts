/**
 * Typed application configuration. Reads from the environment once at import.
 * Secrets must come from the environment / a managed secret store, never code (§12).
 */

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
 * limits (audit F16). Trust only a fixed number of proxy hops in front of us:
 * default 1 in production (the load balancer), false in dev (no proxy, so the
 * socket address is authoritative). Override with TRUST_PROXY (a hop count).
 */
function trustProxyValue(): number | boolean {
  const raw = process.env.TRUST_PROXY;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    if (Number.isNaN(n)) throw new Error('TRUST_PROXY must be a number of proxy hops.');
    return n;
  }
  return process.env.NODE_ENV === 'production' ? 1 : false;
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
    agentSubmissionEnabled: process.env.REMOVAL_AGENT_SUBMISSION_ENABLED
      ? process.env.REMOVAL_AGENT_SUBMISSION_ENABLED === 'true'
      : process.env.NODE_ENV !== 'production',
  },

  providers: {
    // Search auto-selects the COMMERCIAL provider when its key is present (SerpAPI or
    // Brave), so dropping in a key is all it takes to go live. An explicit
    // SEARCH_PROVIDER always wins (e.g. 'duckduckgo' for keyless real results, or
    // 'mock' for CI/tests). No key + no override → mock (deterministic, offline).
    search:
      process.env.SEARCH_PROVIDER ??
      (process.env.SERPAPI_KEY ? 'serpapi' : process.env.BRAVE_API_KEY ? 'brave' : 'mock'),
    screenshot: process.env.SCREENSHOT_PROVIDER ?? 'mock',
    // Breach auto-selects real HIBP when a commercial key is present.
    breach:
      process.env.BREACH_PROVIDER ??
      (process.env.HIBP_API_KEY && process.env.HIBP_API_KEY !== 'CHANGE_ME' ? 'hibp' : 'mock'),
    // Pastes reuse the HIBP commercial key; the free test key 401s on pasteAccount, so this
    // only goes live with a real key (else NoopPasteProvider → no paste findings).
    paste:
      process.env.PASTE_PROVIDER ??
      (process.env.HIBP_API_KEY && process.env.HIBP_API_KEY !== 'CHANGE_ME' ? 'hibp' : 'mock'),
    email: process.env.EMAIL_PROVIDER ?? 'mock',
    emailFrom: process.env.EMAIL_FROM ?? 'alerts@twinid.example',
    // Account-registration discovery (email → registered services). 'holehe' shells out
    // to the open-source CLI and is DEV-REAL only (needs Python + holehe installed);
    // anything else (default) → deterministic mock, so CI/prod never depend on Python.
    account: process.env.ACCOUNT_PROVIDER ?? 'mock',
    holehePath: process.env.HOLEHE_PATH || 'holehe',
  },

  // Discovery cost controls. A full scan queries every broker in the registry (35+);
  // against a paid search API that's 35 API calls per scan. Cap it to bound cost —
  // DISCOVERY_MAX_BROKERS=0 means all (fine for the free mock provider).
  discovery: {
    maxBrokersPerScan: num('DISCOVERY_MAX_BROKERS', 0),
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
  },
} as const;
