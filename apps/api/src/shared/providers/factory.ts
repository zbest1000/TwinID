import { config } from '../../config.js';
import type {
  BreachProvider,
  EmailProvider,
  InfrastructureProvider,
  ScreenshotProvider,
  SearchProvider,
} from './interfaces.js';
import { NoopInfrastructureProvider, ShodanProvider } from './shodan.js';
import {
  MockBreachProvider,
  MockEmailProvider,
  MockScreenshotProvider,
  MockSearchProvider,
} from './mock.js';
import { HibpBreachProvider } from './hibp.js';
import { LeakCheckBreachProvider } from './leakcheck.js';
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
let emailProvider: EmailProvider | undefined;
let infrastructureProvider: InfrastructureProvider | undefined;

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

export function getInfrastructureProvider(): InfrastructureProvider {
  if (!infrastructureProvider) {
    const key = process.env.SHODAN_API_KEY;
    infrastructureProvider =
      key && key !== 'CHANGE_ME' ? new ShodanProvider(key) : new NoopInfrastructureProvider();
  }
  return infrastructureProvider;
}
