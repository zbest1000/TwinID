import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../../config.js';
import { resolveSession, type SessionUser } from '../auth/session-service.js';
import { AppError, forbidden, unauthorized } from '../http/errors.js';
import { csrfCheck } from './csrf.js';

/**
 * Authn/authz wiring (§12 RBAC). A global onRequest hook hydrates `request.authUser`
 * from the session cookie (best-effort; routes decide whether auth is required).
 * Per-route guards (`requireUser` / `requireRole` / `requireVerified`) throw
 * AppErrors that the central error handler maps to the standard envelope.
 */

declare module 'fastify' {
  interface FastifyRequest {
    authUser: SessionUser | null;
    sessionToken: string | null;
  }
}

export async function authPlugin(app: FastifyInstance): Promise<void> {
  app.decorateRequest('authUser', null);
  app.decorateRequest('sessionToken', null);

  // CSRF defence in depth (on top of the SameSite=Lax session cookie): every
  // state-changing request must come from the web origin. Registered before session
  // hydration so a forged request is refused without touching the session store.
  app.addHook('onRequest', async (req: FastifyRequest) => {
    const verdict = csrfCheck({
      method: req.method,
      path: req.url,
      origin: header(req.headers.origin),
      referer: header(req.headers.referer),
      hasSessionCookie: Boolean(req.cookies?.[config.cookie.name]),
      trustedOrigins: config.csrf.trustedOrigins,
      requireOrigin: config.csrf.requireOrigin,
    });
    if (!verdict.ok) {
      req.log.warn({ reason: verdict.reason, origin: req.headers.origin }, 'CSRF check rejected request');
      throw new AppError(403, 'csrf_rejected', 'This request did not come from the TwinID app.');
    }
  });

  app.addHook('onRequest', async (req: FastifyRequest) => {
    const raw = req.cookies?.[config.cookie.name];
    if (!raw) return;
    const user = await resolveSession(raw);
    if (user) {
      req.authUser = user;
      req.sessionToken = raw;
    }
  });
}

const header = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Returns the authenticated user or throws 401. */
export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.authUser) throw unauthorized();
  return req.authUser;
}

/** Like requireUser but also enforces a verified email (gates sensitive flows). */
export function requireVerified(req: FastifyRequest): SessionUser {
  const user = requireUser(req);
  if (!user.emailVerifiedAt) {
    throw forbidden('Verify your email address to continue.');
  }
  return user;
}

export function requireRole(
  req: FastifyRequest,
  ...roles: Array<SessionUser['role']>
): SessionUser {
  const user = requireUser(req);
  if (!roles.includes(user.role)) throw forbidden();
  return user;
}

/** Convenience for setting the session cookie consistently. */
export function setSessionCookie(reply: FastifyReply, rawToken: string, expiresAt: Date): void {
  reply.setCookie(config.cookie.name, rawToken, {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(config.cookie.name, { path: '/' });
}
