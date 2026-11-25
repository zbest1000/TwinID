/**
 * Production provider guard. A production process must never run on a mock/in-memory
 * provider: mock search/breach/account providers FABRICATE findings, the mock email
 * provider silently drops verification / password-reset / removal emails into an
 * array, the mock screenshot provider invents evidence, and the in-memory object
 * store loses evidence on restart.
 *
 * Pure (no config import) so config.ts can call it at load — the API and the worker
 * both refuse to START — and so it is unit-testable.
 */

export interface ResolvedProviders {
  search: string;
  email: string;
  breach: string;
  paste: string;
  account: string;
  screenshot: string;
}

type Env = Record<string, string | undefined>;

const has = (env: Env, name: string) => Boolean(env[name] && env[name] !== 'CHANGE_ME');

/** Real adapters per provider kind, with the credential each one needs (if any). */
export const REAL_PROVIDERS = {
  search: { serpapi: 'SERPAPI_KEY', brave: 'BRAVE_API_KEY', duckduckgo: null },
  email: { postmark: 'POSTMARK_SERVER_TOKEN', resend: 'RESEND_API_KEY' },
  breach: { hibp: 'HIBP_API_KEY', leakcheck: null },
  // 'none' = feature off (returns nothing) — honest, unlike the fabricating mock.
  account: { emailrep: null, holehe: null, none: null },
  screenshot: { 'html-snapshot': null, none: null },
} as const satisfies Record<string, Record<string, string | null>>;

const ENV_VAR: Record<keyof typeof REAL_PROVIDERS, string> = {
  search: 'SEARCH_PROVIDER',
  email: 'EMAIL_PROVIDER',
  breach: 'BREACH_PROVIDER',
  account: 'ACCOUNT_PROVIDER',
  screenshot: 'SCREENSHOT_PROVIDER',
};

/** Every reason this configuration must not run in production (empty = OK). */
export function productionProviderProblems(providers: ResolvedProviders, env: Env): string[] {
  const problems: string[] = [];
  for (const kind of Object.keys(REAL_PROVIDERS) as Array<keyof typeof REAL_PROVIDERS>) {
    const configured = providers[kind];
    const real = REAL_PROVIDERS[kind] as Record<string, string | null>;
    const options = Object.keys(real).join(' | ');
    const envVar = ENV_VAR[kind];
    if (configured === 'mock') {
      problems.push(
        `${envVar} resolves to "mock" — the mock ${kind} provider must not run in production. Set ${envVar} to one of: ${options}.`,
      );
    } else if (!(configured in real)) {
      problems.push(`${envVar}="${configured}" has no implementation. Set ${envVar} to one of: ${options}.`);
    } else {
      const keyVar = real[configured];
      if (keyVar && !has(env, keyVar)) problems.push(`${envVar}=${configured} requires ${keyVar}.`);
    }
  }
  // Pastes: 'mock' here is a no-op (no findings, nothing fabricated), so it is allowed;
  // only a keyless 'hibp' is a misconfiguration.
  if (providers.paste === 'hibp' && !has(env, 'HIBP_API_KEY')) {
    problems.push('PASTE_PROVIDER=hibp requires HIBP_API_KEY.');
  }
  if (!env.S3_ENDPOINT) {
    problems.push(
      'S3_ENDPOINT is not set — object storage would fall back to the in-memory mock and lose résumé/evidence files on restart. Set S3_ENDPOINT (plus S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY).',
    );
  }
  return problems;
}

export function assertProductionProviders(providers: ResolvedProviders, env: Env): void {
  const problems = productionProviderProblems(providers, env);
  if (problems.length > 0) {
    throw new Error(
      `Refusing to start in production with mock or unconfigured providers:\n  - ${problems.join('\n  - ')}`,
    );
  }
}
