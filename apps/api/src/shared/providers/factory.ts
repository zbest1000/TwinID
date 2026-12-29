import { config } from '../../config.js';
import type {
  AccountDiscoveryProvider,
  BreachCatalogProvider,
  BreachProvider,
  EmailProvider,
  InfrastructureProvider,
  PasteProvider,
  ScreenshotProvider,
  SearchProvider,
} from './interfaces.js';
import { NoopInfrastructureProvider, ShodanProvider } from './shodan.js';
import {
  MockAccountDiscoveryProvider,
  NoopAccountDiscoveryProvider,
  MockBreachProvider,
  MockEmailProvider,
  MockScreenshotProvider,
  MockSearchProvider,
} from './mock.js';
import { HibpBreachProvider } from './hibp.js';
import { HibpBreachCatalogProvider, NoopBreachCatalogProvider } from './hibp-catalog.js';
import { HibpPasteProvider, NoopPasteProvider } from './hibp-paste.js';
import { LeakCheckBreachProvider } from './leakcheck.js';
import { HoleheAccountProvider } from './holehe.js';
import { EmailRepAccountProvider } from './emailrep.js';
import { PostmarkEmailProvider, ResendEmailProvider } from './email-http.js';
import { DisabledScreenshotProvider, HtmlSnapshotProvider } from './page-snapshot.js';
import { DuckDuckGoSearchProvider, SerpApiSearchProvider, BraveSearchProvider } from './search.js';
import { withPacing } from './paced-search.js';

/**
 * Resolves the concrete provider implementations from config (§4: "wrap every
 * external dependency behind an internal interface"). Real adapters: search
 * (SerpAPI / Brave / DuckDuckGo), breaches (HIBP / LeakCheck) + HIBP catalogue and
 * pastes, account discovery (EmailRep / Holehe), email (Postmark / Resend), page
 * capture (HTML snapshot), infrastructure (Shodan). Mock providers exist for dev, CI
 * and tests ONLY: config.ts refuses to start a production process on one
 * (production-guard.ts) and this factory independently refuses to construct one in
 * production. Singletons so the mock email provider's `sent` buffer is inspectable in
 * tests.
 */

let searchProvider: SearchProvider | undefined;
let screenshotProvider: ScreenshotProvider | undefined;
let breachProvider: BreachProvider | undefined;
let breachCatalogProvider: BreachCatalogProvider | undefined;
let pasteProvider: PasteProvider | undefined;
let emailProvider: EmailProvider | undefined;
let infrastructureProvider: InfrastructureProvider | undefined;
let accountDiscoveryProvider: AccountDiscoveryProvider | undefined;

/** Second line of defence behind config.ts's boot guard: no mock object in production. */
function refuseMockInProd(envVar: string): void {
  if (config.isProd) {
    throw new Error(`${envVar} resolves to a mock provider, which must not run in production.`);
  }
}

/**
 * True when verification can re-check the LIVE page. Findings produced by the mock
 * search provider point at synthetic URLs, so with it a re-check is only SIMULATED
 * (dev/CI/demo). A production process can never be in simulated mode: the mock
 * search provider is refused at boot, and this returns true there regardless.
 */
export function supportsLiveVerification(): boolean {
  return config.isProd || config.providers.search !== 'mock';
}

/**
 * Resolve a provider by its configured name. Unknown names never silently fall back
 * to mock (audit F09), and the mock itself is refused in production.
 */
function resolveOrFail<T>(
  kind: string,
  configured: string,
  implemented: Record<string, () => T>,
  mock: () => T,
): T {
  const factoryFn = implemented[configured];
  if (factoryFn) return factoryFn();
  const envVar = `${kind.toUpperCase()}_PROVIDER`;
  if (configured !== 'mock') {
    throw new Error(
      `${envVar}="${configured}" has no implementation. Valid values: ${[...Object.keys(implemented), 'mock (dev/CI only)'].join(', ')}.`,
    );
  }
  refuseMockInProd(envVar);
  return mock();
}

export function getSearchProvider(): SearchProvider {
  if (!searchProvider) {
    searchProvider = resolveOrFail<SearchProvider>(
      'search',
      config.providers.search,
      {
        // Keyless real web results — the "real data" option for dev.
        duckduckgo: () => withPacing('duckduckgo', new DuckDuckGoSearchProvider()),
        serpapi: () => {
          const key = process.env.SERPAPI_KEY;
          if (!key || key === 'CHANGE_ME') throw new Error('SEARCH_PROVIDER=serpapi requires SERPAPI_KEY.');
          return withPacing('serpapi', new SerpApiSearchProvider(key));
        },
        brave: () => {
          // Brave's own docs call the variable BRAVE_SEARCH_API_KEY; accept either name.
          const key = process.env.BRAVE_API_KEY || process.env.BRAVE_SEARCH_API_KEY;
          if (!key || key === 'CHANGE_ME') throw new Error('SEARCH_PROVIDER=brave requires BRAVE_API_KEY.');
          return withPacing('brave', new BraveSearchProvider(key));
        },
      },
      () => new MockSearchProvider(),
    );
  }
  return searchProvider;
}

export function getScreenshotProvider(): ScreenshotProvider {
  if (!screenshotProvider) {
    screenshotProvider = resolveOrFail<ScreenshotProvider>(
      'screenshot',
      config.providers.screenshot,
      {
        // Real capture without a headless browser: SSRF-safe fetch → HTML in object storage.
        'html-snapshot': () => new HtmlSnapshotProvider(),
        none: () => new DisabledScreenshotProvider(),
      },
      () => new MockScreenshotProvider(),
    );
  }
  return screenshotProvider;
}

export function getBreachProvider(): BreachProvider {
  if (!breachProvider) {
    const key = process.env.HIBP_API_KEY;
    const hasKey = Boolean(key && key !== 'CHANGE_ME');
    if (config.providers.breach === 'leakcheck') {
      // Keyless, free, REAL breach data (leakcheck.io) — no passwords.
      breachProvider = new LeakCheckBreachProvider(process.env.HIBP_USER_AGENT || undefined);
    } else if (config.providers.breach === 'hibp' && hasKey) {
      breachProvider = new HibpBreachProvider(key!, process.env.HIBP_USER_AGENT || undefined);
    } else if (config.providers.breach === 'hibp' && config.isProd) {
      // Named hibp in prod but no key → fail loud rather than silently faking breaches.
      throw new Error('BREACH_PROVIDER=hibp requires a valid HIBP_API_KEY in production.');
    } else {
      // No real breach source configured → mock (local dev / CI). Real breach data:
      // BREACH_PROVIDER=leakcheck (free, keyless) or =hibp + HIBP_API_KEY (commercial).
      refuseMockInProd('BREACH_PROVIDER');
      breachProvider = new MockBreachProvider();
    }
  }
  return breachProvider;
}

/**
 * Keyless HIBP breach catalogue used to ENRICH breach findings with real data classes and
 * malware/sensitive flags. Active whenever a REAL breach source is configured; with the mock
 * breach provider (CI / offline dev) we hand back a no-op so scans make no network calls and
 * stay hermetic. Needs no API key — the `/breach` and `/latestBreach` endpoints are public.
 */
export function getBreachCatalogProvider(): BreachCatalogProvider {
  if (!breachCatalogProvider) {
    breachCatalogProvider =
      config.providers.breach === 'mock'
        ? new NoopBreachCatalogProvider()
        : new HibpBreachCatalogProvider(process.env.HIBP_USER_AGENT || undefined);
  }
  return breachCatalogProvider;
}

/**
 * HIBP paste provider — public dump-site (Pastebin, …) exposure for an email. Reuses the
 * commercial HIBP key; the free test key 401s on pasteAccount, so it only goes live with a
 * real key. No key → NoopPasteProvider (no findings, hermetic) in dev/CI; fail loud in prod
 * if PASTE_PROVIDER=hibp is set without a key.
 */
export function getPasteProvider(): PasteProvider {
  if (!pasteProvider) {
    const key = process.env.HIBP_API_KEY;
    const hasKey = Boolean(key && key !== 'CHANGE_ME');
    if (config.providers.paste === 'hibp' && hasKey) {
      pasteProvider = new HibpPasteProvider(key!, process.env.HIBP_USER_AGENT || undefined);
    } else if (config.providers.paste === 'hibp' && config.isProd) {
      throw new Error('PASTE_PROVIDER=hibp requires a valid HIBP_API_KEY in production.');
    } else {
      pasteProvider = new NoopPasteProvider();
    }
  }
  return pasteProvider;
}

export function getEmailProvider(): EmailProvider {
  if (!emailProvider) {
    emailProvider = resolveOrFail<EmailProvider>(
      'email',
      config.providers.email,
      {
        postmark: () => {
          const token = process.env.POSTMARK_SERVER_TOKEN;
          if (!token || token === 'CHANGE_ME') {
            throw new Error('EMAIL_PROVIDER=postmark requires POSTMARK_SERVER_TOKEN.');
          }
          return new PostmarkEmailProvider(token, {
            defaultFrom: config.providers.emailFrom,
            messageStream: process.env.POSTMARK_MESSAGE_STREAM || undefined,
          });
        },
        resend: () => {
          const key = process.env.RESEND_API_KEY;
          if (!key || key === 'CHANGE_ME') throw new Error('EMAIL_PROVIDER=resend requires RESEND_API_KEY.');
          return new ResendEmailProvider(key, { defaultFrom: config.providers.emailFrom });
        },
      },
      () => new MockEmailProvider(),
    );
  }
  return emailProvider;
}

export function getAccountDiscoveryProvider(): AccountDiscoveryProvider {
  if (!accountDiscoveryProvider) {
    if (config.providers.account === 'holehe') {
      // Requires the holehe CLI on PATH (or HOLEHE_PATH) — never the default.
      accountDiscoveryProvider = new HoleheAccountProvider(config.providers.holehePath);
    } else if (config.providers.account === 'emailrep') {
      // Pure HTTPS (works in CI/prod when keyed). Free without a key but rate-limited;
      // EMAILREP_API_KEY raises the limit.
      const key = process.env.EMAILREP_API_KEY;
      accountDiscoveryProvider = new EmailRepAccountProvider(
        key && key !== 'CHANGE_ME' ? key : undefined,
      );
    } else if (config.providers.account === 'none') {
      accountDiscoveryProvider = new NoopAccountDiscoveryProvider();
    } else {
      refuseMockInProd('ACCOUNT_PROVIDER');
      accountDiscoveryProvider = new MockAccountDiscoveryProvider();
    }
  }
  return accountDiscoveryProvider;
}

export function getInfrastructureProvider(): InfrastructureProvider {
  if (!infrastructureProvider) {
    const key = process.env.SHODAN_API_KEY;
    infrastructureProvider =
      key && key !== 'CHANGE_ME' ? new ShodanProvider(key) : new NoopInfrastructureProvider();
  }
  return infrastructureProvider;
}
