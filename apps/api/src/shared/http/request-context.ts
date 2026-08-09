import type { FastifyRequest } from 'fastify';

/** Pulls the audit/analytics context off a request in one place. */
export function requestContext(req: FastifyRequest): {
  ipAddress: string | null;
  userAgent: string | null;
  sessionId: string | null;
} {
  return {
    ipAddress: req.ip ?? null,
    userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
    // The analytics session id is supplied by the web client for anonymous funnel
    // attribution before login; falls back to the request id.
    sessionId: (req.headers['x-session-id'] as string | undefined) ?? req.id ?? null,
  };
}
