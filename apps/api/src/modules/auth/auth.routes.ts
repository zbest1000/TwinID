import type { FastifyInstance } from 'fastify';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import {
  clearSessionCookie,
  requireUser,
  setSessionCookie,
} from '../../shared/authz/plugin.js';
import * as authService from './auth.service.js';
import * as passkey from './passkey.service.js';
import {
  confirmPasswordResetSchema,
  loginSchema,
  mfaVerifySchema,
  passkeyAuthVerifySchema,
  passkeyRegisterVerifySchema,
  registerSchema,
  requestPasswordResetSchema,
  verifyEmailSchema,
} from './auth.schemas.js';

// Tight per-route limit for credential-testing endpoints: caps password spraying,
// online TOTP guessing, and reset-email bombing that the global 100/min misses
// (audit F17). Keyed by client IP (now spoof-resistant via config.trustProxy, F16).
const authThrottle = { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.post('/auth/register', async (req, reply) => {
    const input = parse(registerSchema, req.body);
    const { user, session } = await authService.register(input, requestContext(req));
    setSessionCookie(reply, session.rawToken, session.expiresAt);
    reply.code(201);
    return ok(user, req.id);
  });

  app.post('/auth/login', authThrottle, async (req, reply) => {
    const input = parse(loginSchema, req.body);
    const { user, session } = await authService.login(input, requestContext(req));
    setSessionCookie(reply, session.rawToken, session.expiresAt);
    return ok(user, req.id);
  });

  app.post('/auth/logout', async (req, reply) => {
    await authService.logout(req.sessionToken, req.authUser?.id ?? null, requestContext(req));
    clearSessionCookie(reply);
    return ok({ ok: true }, req.id);
  });

  app.get('/auth/me', async (req) => {
    const user = requireUser(req);
    return ok(
      {
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerifiedAt !== null,
        mfaEnabled: user.mfaEnabled,
        role: user.role,
      },
      req.id,
    );
  });

  app.post('/auth/email/verify', async (req) => {
    const { token } = parse(verifyEmailSchema, req.body);
    const user = await authService.verifyEmail(token, requestContext(req));
    return ok(user, req.id);
  });

  // Throttled like the other email-sending routes so it cannot be used to mail-bomb.
  app.post('/auth/email/verify/resend', authThrottle, async (req) => {
    const user = requireUser(req);
    const result = await authService.resendVerification(user.id, requestContext(req));
    return ok({ ok: true, ...result }, req.id);
  });

  app.post('/auth/password/reset/request', authThrottle, async (req) => {
    const { email } = parse(requestPasswordResetSchema, req.body);
    await authService.requestPasswordReset(email, requestContext(req));
    // Always 200 — never disclose whether the email exists.
    return ok({ ok: true }, req.id);
  });

  app.post('/auth/password/reset', async (req) => {
    const { token, password } = parse(confirmPasswordResetSchema, req.body);
    await authService.confirmPasswordReset(token, password, requestContext(req));
    return ok({ ok: true }, req.id);
  });

  // ── MFA (TOTP) ──────────────────────────────────────────────────────────────
  app.post('/auth/mfa/setup', async (req) => {
    const user = requireUser(req);
    const result = await authService.startMfaSetup(user.id, user.email, requestContext(req));
    return ok(result, req.id);
  });

  app.post('/auth/mfa/verify', authThrottle, async (req) => {
    const user = requireUser(req);
    const { token } = parse(mfaVerifySchema, req.body);
    await authService.confirmMfa(user.id, token, requestContext(req));
    return ok({ mfaEnabled: true }, req.id);
  });

  // ── Passkey (WebAuthn) ───────────────────────────────────────────────────────
  app.get('/auth/passkey/list', async (req) => {
    const user = requireUser(req);
    return ok(await passkey.listUserPasskeys(user.id), req.id);
  });

  app.post('/auth/passkey/register/options', async (req) => {
    const user = requireUser(req);
    const options = await passkey.getRegistrationOptions(user.id, user.email);
    return ok(options, req.id);
  });

  app.post('/auth/passkey/register', async (req) => {
    const user = requireUser(req);
    const { response } = parse(passkeyRegisterVerifySchema, req.body);
    await passkey.verifyRegistration(
      user.id,
      response as RegistrationResponseJSON,
      requestContext(req),
    );
    return ok({ registered: true }, req.id);
  });

  app.post('/auth/passkey/authenticate/options', async (req) => {
    const email = (req.body as { email?: string } | undefined)?.email;
    const options = await passkey.getAuthenticationOptions(email);
    return ok(options, req.id);
  });

  app.post('/auth/passkey/authenticate', authThrottle, async (req, reply) => {
    const { response } = parse(passkeyAuthVerifySchema, req.body);
    const { session } = await passkey.verifyAuthentication(
      response as AuthenticationResponseJSON,
      requestContext(req),
    );
    setSessionCookie(reply, session.rawToken, session.expiresAt);
    return ok({ authenticated: true }, req.id);
  });
}
