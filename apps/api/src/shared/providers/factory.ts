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

export function getSearchProvider(): SearchProvider {
  if (!searchProvider) {
    switch (config.providers.search) {
      // case 'serpapi': searchProvider = new SerpApiSearchProvider(); break;
      default:
        searchProvider = new MockSearchProvider();
    }
  }
  return searchProvider;
}

export function getScreenshotProvider(): ScreenshotProvider {
  if (!screenshotProvider) {
    screenshotProvider = new MockScreenshotProvider();
  }
  return screenshotProvider;
}

export function getBreachProvider(): BreachProvider {
  if (!breachProvider) {
    const key = process.env.HIBP_API_KEY;
    if (config.providers.breach === 'hibp' && key && key !== 'CHANGE_ME') {
      breachProvider = new HibpBreachProvider(key, process.env.HIBP_USER_AGENT || undefined);
    } else {
      // No key configured → mock (local dev / CI). Real breach data requires a
      // commercial HIBP key set via HIBP_API_KEY + BREACH_PROVIDER=hibp.
      breachProvider = new MockBreachProvider();
    }
  }
  return breachProvider;
}

export function getEmailProvider(): EmailProvider {
  if (!emailProvider) {
    emailProvider = new MockEmailProvider();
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
