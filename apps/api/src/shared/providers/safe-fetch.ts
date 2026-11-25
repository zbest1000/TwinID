import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * SSRF-safe, bounded fetch of an UNTRUSTED public URL (finding URLs come from
 * scraped search results, so they are hostile input).
 *
 *  1. Scheme allowlist (http/https) and no credentials in the URL.
 *  2. The host is resolved ONCE; every returned address must be public.
 *  3. The connection is PINNED to that vetted address through the socket `lookup`
 *     hook, so there is no second DNS resolution an attacker could answer
 *     differently (DNS rebinding). TLS still validates the certificate against the
 *     hostname (SNI/servername unchanged).
 *  4. The body is streamed and the socket destroyed once `maxBytes` is reached — a
 *     huge or endless response can never be buffered.
 *  5. One hard deadline covers DNS + connect + headers + body.
 *  6. Redirects are never followed (a 3xx is returned to the caller as-is).
 *
 * Built on node:http(s) rather than global fetch because Node's bundled undici does
 * not expose a dispatcher we could pin without adding a dependency.
 */

const blocked = new BlockList();
// IPv4: this-network, private, CGNAT, loopback, link-local (incl. cloud metadata),
// IETF protocol assignments, documentation/benchmark ranges, multicast, reserved.
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
// IPv6: unspecified/loopback, unique-local, link-local, multicast, documentation,
// and the NAT64 / 6to4 / Teredo prefixes that can embed an arbitrary IPv4 target.
for (const [net, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['2001::', 32],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** True for any address we refuse to connect to (private, loopback, link-local, …). */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return true; // not an IP at all → refuse
  if (family === 4) return blocked.check(ip, 'ipv4');
  const v6 = ip.toLowerCase();
  // IPv4-mapped (::ffff:a.b.c.d or ::ffff:hhhh:hhhh) → judge the embedded IPv4.
  const mapped = /^::ffff:(.+)$/.exec(v6)?.[1];
  if (mapped) {
    if (isIP(mapped) === 4) return isPrivateIp(mapped);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return isPrivateIp(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
    return true;
  }
  return blocked.check(v6, 'ipv6');
}

export interface VettedAddress {
  address: string;
  family: 4 | 6;
}

export type LookupAll = (host: string) => Promise<Array<{ address: string; family: number }>>;

const defaultLookup: LookupAll = (host) => dnsLookup(host, { all: true });

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

/**
 * Validate the URL and resolve its host to ONE public address to pin the connection
 * to. Rejects if ANY resolved address is non-public (a mixed answer is a classic
 * rebinding setup, so we don't cherry-pick the public one).
 */
export async function vetPublicUrl(
  rawUrl: string,
  lookup: LookupAll = defaultLookup,
): Promise<{ url: URL; pinned: VettedAddress }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError('invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError('unsupported scheme');
  }
  if (url.username || url.password) throw new UnsafeUrlError('credentials in URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  const addrs = literal ? [{ address: host, family: literal }] : await lookup(host);
  if (addrs.length === 0) throw new UnsafeUrlError('host did not resolve');
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new UnsafeUrlError('blocked non-public address');
  }
  const first = addrs[0]!;
  return { url, pinned: { address: first.address, family: first.family === 6 ? 6 : 4 } };
}

export interface CappedResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer; // at most maxBytes
  truncated: boolean; // the response was longer than maxBytes
}

export interface CappedFetchOptions {
  maxBytes: number;
  timeoutMs: number;
  headers?: Record<string, string>;
}

/**
 * GET `url` over a connection pinned to `pinned` (already vetted by the caller),
 * reading at most `maxBytes` of body within `timeoutMs` overall. Never follows
 * redirects. Exported separately from `safeFetch` so the transport can be
 * unit-tested against a local server.
 */
export function fetchPinned(
  url: URL,
  pinned: VettedAddress,
  opts: CappedFetchOptions,
): Promise<CappedResponse> {
  return new Promise<CappedResponse>((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (err: Error | null, value?: CappedResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      req.destroy();
      if (err) reject(err);
      else resolve(value!);
    };

    const req = mod.request(
      url,
      {
        method: 'GET',
        agent: false, // fresh socket per call: never reuse a connection to another address
        headers: {
          'user-agent': 'TwinID-Verifier/1.0 (+removal re-check)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'accept-encoding': 'identity', // no compression → the byte cap is the real cap
          ...opts.headers,
        },
        // Pin: whatever hostname the socket layer asks for, answer with the vetted
        // address. (Not invoked for IP-literal hosts, which were vetted directly.)
        lookup: (_host, lookupOpts, cb) => {
          if (typeof lookupOpts === 'object' && lookupOpts.all) {
            (cb as unknown as (e: null, a: VettedAddress[]) => void)(null, [pinned]);
          } else {
            cb(null, pinned.address, pinned.family);
          }
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          const room = opts.maxBytes - size;
          if (chunk.length >= room) {
            chunks.push(chunk.subarray(0, room));
            size += room;
            // Stop reading: tear the socket down instead of draining the rest.
            finish(null, {
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks, size),
              truncated: chunk.length > room || !res.complete,
            });
            return;
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        res.on('end', () =>
          finish(null, {
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks, size),
            truncated: false,
          }),
        );
        res.on('error', (err) => finish(err));
      },
    );
    const deadline = setTimeout(
      () => finish(new Error(`timed out after ${opts.timeoutMs}ms`)),
      opts.timeoutMs,
    );
    req.on('error', (err) => finish(err));
    req.end();
  });
}

/** Vet + pin + capped fetch in one call. Throws UnsafeUrlError for blocked targets. */
export async function safeFetch(
  rawUrl: string,
  opts: CappedFetchOptions & { lookup?: LookupAll },
): Promise<CappedResponse> {
  const started = Date.now();
  const vetted = await Promise.race([
    vetPublicUrl(rawUrl, opts.lookup),
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error('DNS resolution timed out')), opts.timeoutMs);
      t.unref();
    }),
  ]);
  const remaining = Math.max(1, opts.timeoutMs - (Date.now() - started));
  return fetchPinned(vetted.url, vetted.pinned, { ...opts, timeoutMs: remaining });
}
