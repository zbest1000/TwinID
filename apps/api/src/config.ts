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
  for (const required of ['INBOUND_WEBHOOK_SECRET', 'SESSION_SECRET']) {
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

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: num('PORT', 4000),

  // Cookies are Secure in production only so local http dev still works.
  cookie: {
    name: 'twinid_session',
    secure: process.env.NODE_ENV === 'production',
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
  },

  providers: {
    search: process.env.SEARCH_PROVIDER ?? 'mock',
    screenshot: process.env.SCREENSHOT_PROVIDER ?? 'mock',
    breach: process.env.BREACH_PROVIDER ?? 'mock',
    email: process.env.EMAIL_PROVIDER ?? 'mock',
    emailFrom: process.env.EMAIL_FROM ?? 'alerts@twinid.example',
  },
} as const;
