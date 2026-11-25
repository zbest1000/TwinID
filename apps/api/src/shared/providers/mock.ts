import { createHash } from 'node:crypto';
import type {
  AccountDiscoveryProvider,
  AccountHit,
  BreachProvider,
  BreachRecord,
  EmailMessage,
  EmailProvider,
  ScreenshotProvider,
  ScreenshotResult,
  SearchProvider,
  SearchResult,
} from './interfaces.js';

/**
 * Deterministic, offline mock providers for local dev, tests, and CI. They satisfy
 * the provider contracts (including the §4 guardrails: no social crawling, no
 * passwords) so the whole pipeline runs without external API keys. Real providers
 * (SerpAPI, Browserless, HIBP, Postmark) drop in behind the same interfaces.
 */

export class MockSearchProvider implements SearchProvider {
  async search(
    query: string,
    opts: { siteFilter?: string; limit?: number } = {},
  ): Promise<SearchResult[]> {
    const limit = opts.limit ?? 5;
    const seed = createHash('sha256').update(query + (opts.siteFilter ?? '')).digest();
    const results: SearchResult[] = [];
    for (let i = 0; i < limit; i++) {
      const n = seed[i % seed.length]!;
      const host = opts.siteFilter ?? `example-${n % 7}.com`;
      results.push({
        url: `https://${host}/result/${n}-${i}`,
        title: `Public mention for "${query.replace(/"/g, '')}" (#${i + 1})`,
        snippet: `Mock snippet referencing ${query}. No real data.`,
        sourceType: opts.siteFilter ? 'forum' : 'search_engine',
      });
    }
    return results;
  }
}

export class MockScreenshotProvider implements ScreenshotProvider {
  async capture(url: string): Promise<ScreenshotResult> {
    const hash = createHash('sha256').update(`screenshot:${url}`).digest('hex');
    return {
      storageUrl: `mock-s3://twinid-evidence/${hash}.png`,
      hash,
      capturedAt: new Date().toISOString(),
    };
  }
}

export class MockBreachProvider implements BreachProvider {
  async lookupEmail(email: string): Promise<BreachRecord[]> {
    // Deterministic: emails whose local part length is even "appear" in a breach.
    const local = email.split('@')[0] ?? '';
    if (local.length % 2 !== 0) return [];
    return [
      {
        breachName: 'MockServiceBreach2021',
        dateAdded: '2021-06-01T00:00:00Z',
        dataClasses: ['Email addresses', 'Usernames'], // never passwords
        email,
        domain: 'mockservice.example', // the real breached site
      },
    ];
  }
}

/** ACCOUNT_PROVIDER=none — account discovery switched off; reports nothing (never fabricates). */
export class NoopAccountDiscoveryProvider implements AccountDiscoveryProvider {
  readonly live = false;
  async discoverAccounts(): Promise<AccountHit[]> {
    return [];
  }
}

export class MockAccountDiscoveryProvider implements AccountDiscoveryProvider {
  readonly live = false;
  async discoverAccounts(email: string): Promise<AccountHit[]> {
    // Deterministic offline stand-in: derive a small, stable set from the address so
    // tests and CI exercise the endpoint without spawning the real holehe CLI.
    const local = email.split('@')[0] ?? '';
    if (local.length % 2 !== 0) return [];
    return [
      { site: 'twitter.com', category: 'social', url: 'https://twitter.com' },
      { site: 'eventbrite.com', category: 'events', url: 'https://eventbrite.com' },
      { site: 'lastpass.com', category: 'security', url: 'https://lastpass.com' },
    ];
  }
}

export class MockEmailProvider implements EmailProvider {
  public readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<{ id: string }> {
    this.sent.push(message);
    // Visible in dev logs so verification/reset links are testable without a real ESP.
    // eslint-disable-next-line no-console
    console.log(
      `[mock-email] to=${message.to}${message.cc ? ` cc=${message.cc}` : ''}${message.replyTo ? ` replyTo=${message.replyTo}` : ''} subject="${message.subject}"`,
    );
    return { id: createHash('sha256').update(JSON.stringify(message)).digest('hex').slice(0, 16) };
  }
}
