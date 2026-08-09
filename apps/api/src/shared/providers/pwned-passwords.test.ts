import { afterEach, describe, expect, it, vi } from 'vitest';
import { PwnedPasswordsProvider, pwnedCountForSuffix } from './pwned-passwords.js';

afterEach(() => vi.unstubAllGlobals());

// SHA1('password') = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8 → prefix 5BAA6, suffix 1E4C9…
const SUFFIX = '1E4C9B93F3F0682250B6CF8331B7EE68FD8';
const RANGE = ['0018A45C4D1DEF81644B54AB7F969B88D65:1', `${SUFFIX}:52372427`, 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0'].join('\r\n');

describe('pwnedCountForSuffix', () => {
  it('returns the breach count for a matching suffix (case-insensitive)', () => {
    expect(pwnedCountForSuffix(RANGE, SUFFIX)).toBe(52372427);
    expect(pwnedCountForSuffix(RANGE, SUFFIX.toLowerCase())).toBe(52372427);
  });
  it('returns 0 when the suffix is absent (safe password / padding row)', () => {
    expect(pwnedCountForSuffix(RANGE, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(0);
  });
});

describe('PwnedPasswordsProvider.range', () => {
  it('validates the prefix is 5 hex chars (never proxies junk)', async () => {
    await expect(new PwnedPasswordsProvider().range('xyz')).rejects.toThrow(/5 hex/);
    await expect(new PwnedPasswordsProvider().range('5BAA61')).rejects.toThrow(/5 hex/);
  });

  it('proxies the uppercased prefix to HIBP with Add-Padding and returns the text', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => ({
      ok: true,
      status: 200,
      text: async () => RANGE,
    }));
    vi.stubGlobal('fetch', fetchMock);
    const text = await new PwnedPasswordsProvider().range('5baa6');
    expect(fetchMock.mock.calls[0]![0]).toBe('https://api.pwnedpasswords.com/range/5BAA6');
    expect(fetchMock.mock.calls[0]![1].headers['Add-Padding']).toBe('true');
    expect(text).toBe(RANGE);
  });
});
