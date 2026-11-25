import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchPinned, isPrivateIp, safeFetch, UnsafeUrlError, vetPublicUrl } from './safe-fetch.js';

describe('isPrivateIp', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1', // hex form of an IPv4-mapped loopback
    '64:ff9b::7f00:1', // NAT64-embedded loopback
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'allows public %s',
    (ip) => {
      expect(isPrivateIp(ip)).toBe(false);
    },
  );
});

describe('vetPublicUrl', () => {
  const pub = async () => [{ address: '93.184.216.34', family: 4 }];

  it('rejects non-http schemes, credentials and invalid URLs', async () => {
    await expect(vetPublicUrl('file:///etc/passwd', pub)).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(vetPublicUrl('https://user:pw@example.com/', pub)).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(vetPublicUrl('nope', pub)).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it('rejects private IP literals without any DNS lookup', async () => {
    const lookup = async () => {
      throw new Error('must not be called');
    };
    await expect(vetPublicUrl('http://127.0.0.1:8080/', lookup)).rejects.toThrow(/non-public/);
    await expect(vetPublicUrl('http://[::1]/', lookup)).rejects.toThrow(/non-public/);
    await expect(vetPublicUrl('http://169.254.169.254/latest/meta-data', lookup)).rejects.toThrow(/non-public/);
  });

  it('rejects a host when ANY resolved address is private (mixed rebinding answer)', async () => {
    const mixed = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    await expect(vetPublicUrl('https://evil.example/', mixed)).rejects.toThrow(/non-public/);
  });

  it('returns the address to pin for a public host', async () => {
    const { pinned } = await vetPublicUrl('https://example.com/x', pub);
    expect(pinned).toEqual({ address: '93.184.216.34', family: 4 });
  });
});

describe('fetchPinned (transport)', () => {
  let server: http.Server;
  let port: number;
  const pinned = { address: '127.0.0.1', family: 4 as const };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/html' });
        // Endless body: only the byte cap can end this request.
        const timer = setInterval(() => res.write('x'.repeat(16_384)), 1);
        res.on('close', () => clearInterval(timer));
        return;
      }
      if (req.url === '/hang') return; // never responds
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://127.0.0.1:1/internal' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`host=${req.headers.host}`);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('connects to the PINNED address, not whatever the hostname would resolve to', async () => {
    // rebind.invalid does not resolve at all; the request only succeeds because the
    // socket lookup is answered with the vetted address.
    const res = await fetchPinned(new URL(`http://rebind.invalid:${port}/ok`), pinned, {
      maxBytes: 1000,
      timeoutMs: 2000,
    });
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe(`host=rebind.invalid:${port}`);
    expect(res.truncated).toBe(false);
  });

  it('stops at the byte cap on an endless body', async () => {
    const res = await fetchPinned(new URL(`http://pinned.invalid:${port}/big`), pinned, {
      maxBytes: 50_000,
      timeoutMs: 5000,
    });
    expect(res.body.length).toBe(50_000);
    expect(res.truncated).toBe(true);
  });

  it('enforces the overall deadline', async () => {
    await expect(
      fetchPinned(new URL(`http://pinned.invalid:${port}/hang`), pinned, { maxBytes: 1000, timeoutMs: 150 }),
    ).rejects.toThrow(/timed out/);
  });

  it('does not follow redirects', async () => {
    const res = await fetchPinned(new URL(`http://pinned.invalid:${port}/redirect`), pinned, {
      maxBytes: 1000,
      timeoutMs: 2000,
    });
    expect(res.status).toBe(302);
  });

  it('safeFetch refuses a hostname that resolves to loopback', async () => {
    await expect(
      safeFetch(`http://localhost:${port}/ok`, {
        maxBytes: 1000,
        timeoutMs: 2000,
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
  });
});
