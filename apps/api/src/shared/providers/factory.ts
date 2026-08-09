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
import { DuckDuckGoSearchProvider, SerpApiSearchProvider, BraveSearchProvider } from './search.js';

/**
 * Resolves the concrete provider implementations from config (§4: "wrap every
 * external dependency behind an internal interface"). MVP ships mock providers;
 * real adapters (SerpAPI/Bing, Browserless/ScrapingBee, HIBP, Postmark/SES) are
 * added here without touching domain code. Singletons so the mock email provider's
 * `sent` buffer is inspectable in tests.
 */

let searchProvider: SearchProvider | undefined;
let screenshotProvider: ScreenshotProvider | undefined;
let breachProvider: BreachProvider | undefined;
let breachCatalogProvider: BreachCatalogProvider | undefined;
let pasteProvider: PasteProvider | undefined;
let emailProvider: EmailProvider | undefined;
let infrastructureProvider: InfrastructureProvider | undefined;
let accountDiscoveryProvider: AccountDiscoveryProvider | undefined;

/**
 * A provider named in config but with no real adapter yet must NOT silently fall
 * back to mock in production — that would ship fabricated "findings" and route
 * removal/auth emails into an in-memory array with no error (audit F09). Fail loud
 * at first use in prod; in dev, mock is the intended offline behavior.
 */
function resolveOrFail<T>(
  kind: string,
  configured: string,
  implemented: Record<string, () => T>,
  mock: () => T,
): T {
  const factoryFn = implemented[configured];
  if (factoryFn) return factoryFn();
  if (configured !== 'mock' && config.isProd) {
    throw new Error(
      `${kind} provider "${configured}" has no implementation. ` +
        `Set a valid ${kind.toUpperCase()}_PROVIDER or wire the adapter before production use.`,
    );
  }
  return mock();
}

export function getSearchProvider(): SearchProvider {
  if (!searchProvider) {
    searchProvider = resolveOrFail<SearchProvider>(
      'search',
      config.providers.search,
      {
        // Keyless real web results — the "real data" option for dev.
        duckduckgo: () => new DuckDuckGoSearchProvider(),
        serpapi: () => {
          const key = process.env.SERPAPI_KEY;
          if (!key || key === 'CHANGE_ME') throw new Error('SEARCH_PROVIDER=serpapi requires SERPAPI_KEY.');
          return new SerpApiSearchProvider(key);
        },
        brave: () => {
          const key = process.env.BRAVE_API_KEY;
          if (!key || key === 'CHANGE_ME') throw new Error('SEARCH_PROVIDER=brave requires BRAVE_API_KEY.');
          return new BraveSearchProvider(key);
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
        // 'browserless': () => new BrowserlessScreenshotProvider(),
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
        // 'postmark': () => new PostmarkEmailProvider(),
        // 'ses': () => new SesEmailProvider(),
      },
      () => new MockEmailProvider(),
    );
  }
  return emailProvider;
}

export function getAccountDiscoveryProvider(): AccountDiscoveryProvider {
  if (!accountDiscoveryProvider) {
    if (config.providers.account === 'holehe') {
      // DEV-REAL: requires the holehe CLI on PATH (or HOLEHE_PATH). Never the default,
      // so CI/prod images without holehe fall through to the deterministic mock.
      accountDiscoveryProvider = new HoleheAccountProvider(config.providers.holehePath);
    } else if (config.providers.account === 'emailrep') {
      // Pure HTTPS (works in CI/prod when keyed). Free without a key but rate-limited;
      // EMAILREP_API_KEY raises the limit.
      const key = process.env.EMAILREP_API_KEY;
      accountDiscoveryProvider = new EmailRepAccountProvider(
        key && key !== 'CHANGE_ME' ? key : undefined,
      );
    } else {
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
