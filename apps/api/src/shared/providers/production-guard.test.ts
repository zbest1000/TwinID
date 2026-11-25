import { describe, expect, it } from 'vitest';
import { assertProductionProviders, productionProviderProblems } from './production-guard.js';

const good = {
  search: 'serpapi',
  email: 'postmark',
  breach: 'hibp',
  paste: 'hibp',
  account: 'none',
  screenshot: 'html-snapshot',
};
const goodEnv = {
  SERPAPI_KEY: 'k',
  POSTMARK_SERVER_TOKEN: 't',
  HIBP_API_KEY: 'h',
  S3_ENDPOINT: 'https://s3.example',
};

describe('production provider guard', () => {
  it('accepts a fully real configuration', () => {
    expect(productionProviderProblems(good, goodEnv)).toEqual([]);
    expect(() => assertProductionProviders(good, goodEnv)).not.toThrow();
  });

  it.each([
    ['search', 'SEARCH_PROVIDER'],
    ['email', 'EMAIL_PROVIDER'],
    ['breach', 'BREACH_PROVIDER'],
    ['account', 'ACCOUNT_PROVIDER'],
    ['screenshot', 'SCREENSHOT_PROVIDER'],
  ] as const)('refuses a mock %s provider and names %s', (kind, envVar) => {
    const problems = productionProviderProblems({ ...good, [kind]: 'mock' }, goodEnv);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(envVar);
    expect(problems[0]).toContain('mock');
    expect(() => assertProductionProviders({ ...good, [kind]: 'mock' }, goodEnv)).toThrow(envVar);
  });

  it('refuses an unknown provider name and a real provider without its key', () => {
    expect(productionProviderProblems({ ...good, email: 'ses' }, goodEnv)[0]).toMatch(
      /EMAIL_PROVIDER="ses" has no implementation/,
    );
    expect(productionProviderProblems(good, { ...goodEnv, POSTMARK_SERVER_TOKEN: undefined })).toEqual([
      'EMAIL_PROVIDER=postmark requires POSTMARK_SERVER_TOKEN.',
    ]);
    expect(productionProviderProblems(good, { ...goodEnv, SERPAPI_KEY: 'CHANGE_ME' })).toEqual([
      'SEARCH_PROVIDER=serpapi requires SERPAPI_KEY.',
    ]);
  });

  it('allows the no-op paste provider but not a keyless hibp paste provider', () => {
    expect(productionProviderProblems({ ...good, paste: 'mock' }, goodEnv)).toEqual([]);
    expect(
      productionProviderProblems({ ...good, breach: 'leakcheck' }, { ...goodEnv, HIBP_API_KEY: undefined }),
    ).toEqual(['PASTE_PROVIDER=hibp requires HIBP_API_KEY.']);
  });

  it('refuses the in-memory object store', () => {
    expect(productionProviderProblems(good, { ...goodEnv, S3_ENDPOINT: '' })[0]).toContain('S3_ENDPOINT');
  });

  it('reports every problem at once', () => {
    const all = { search: 'mock', email: 'mock', breach: 'mock', paste: 'mock', account: 'mock', screenshot: 'mock' };
    expect(productionProviderProblems(all, {})).toHaveLength(6);
  });
});
