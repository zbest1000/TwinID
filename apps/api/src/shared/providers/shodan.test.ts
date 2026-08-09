import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoopInfrastructureProvider, ShodanProvider } from './shodan.js';

function mockFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as unknown as Response);
}

afterEach(() => vi.unstubAllGlobals());

describe('NoopInfrastructureProvider', () => {
  it('is not live and returns no exposure', async () => {
    const p = new NoopInfrastructureProvider();
    expect(p.live).toBe(false);
    expect(await p.searchExposure('example.com')).toEqual([]);
  });
});

describe('ShodanProvider', () => {
  const p = new ShodanProvider('test-key');

  it('is live and maps matches to ExposedService', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(200, {
        matches: [
          { ip_str: '1.2.3.4', port: 443, transport: 'tcp', hostnames: ['mail.example.com'], org: 'Example Org', product: 'nginx' },
        ],
      }),
    );
    expect(p.live).toBe(true);
    const out = await p.searchExposure('example.com');
    expect(out).toHaveLength(1);
    expect(out[0]!.ip).toBe('1.2.3.4');
    expect(out[0]!.port).toBe(443);
    expect(out[0]!.product).toBe('nginx');
    expect(out[0]!.summary).toContain('nginx');
  });

  it('throws on an invalid key (401)', async () => {
    vi.stubGlobal('fetch', mockFetch(401, undefined));
    await expect(p.searchExposure('example.com')).rejects.toThrow(/SHODAN_API_KEY/);
  });

  it('handles an empty result set', async () => {
    vi.stubGlobal('fetch', mockFetch(200, {}));
    expect(await p.searchExposure('example.com')).toEqual([]);
  });
});
