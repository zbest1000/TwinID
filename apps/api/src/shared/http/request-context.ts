import type { FastifyRequest } from 'fastify';

/**
 * ISO country from a trusted CDN edge geo header (audit §3 #8). Cloudflare sets
 * cf-ipcountry, Vercel sets x-vercel-ip-country; a generic x-geo-country is also
 * honored. Absent in local dev (no CDN) → null, so the caller falls back to the
 * client-declared country. These headers are only trustworthy behind the same proxy
 * boundary as trustProxy — set them only at the edge, strip client-supplied copies.
 */
function geoCountry(req: FastifyRequest): string | null {
  const raw =
    (req.headers['cf-ipcountry'] as string | undefined) ??
    (req.headers['x-vercel-ip-country'] as string | undefined) ??
    (req.headers['x-geo-country'] as string | undefined);
  const code = raw?.trim().toUpperCase();
  return code && code !== 'XX' ? code : null;
}

/** Pulls the audit/analytics context off a request in one place. */
export function requestContext(req: FastifyRequest): {
  ipAddress: string | null;
  userAgent: string | null;
  sessionId: string | null;
  country: string | null;
} {
  return {
    ipAddress: req.ip ?? null,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
    // The analytics session id is supplied by the web client for anonymous funnel
    // attribution before login; falls back to the request id.
    sessionId: (req.headers['x-session-id'] as string | undefined) ?? req.id ?? null,
    country: geoCountry(req),
  };
}
