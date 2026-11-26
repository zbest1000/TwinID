import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { config } from '../../config.js';
import { badRequest, unauthorized } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { createSession, type CreatedSession } from '../../shared/auth/session-service.js';
import type { ReqCtx } from './auth.service.js';
import * as repo from './auth.repo.js';

/**
 * Passkey (WebAuthn) support (brief §2.1 #1). Challenges are persisted (DB) and
 * single-use: we read the challenge straight out of the signed clientDataJSON, then
 * atomically consume the matching row, which works for both the credential-bound
 * registration flow and the usernameless authentication flow.
 */

function challengeFromResponse(clientDataJSONB64Url: string): string {
  const json = JSON.parse(Buffer.from(clientDataJSONB64Url, 'base64url').toString('utf8'));
  if (typeof json.challenge !== 'string') throw badRequest('Malformed WebAuthn response.');
  return json.challenge as string;
}

/**
 * Registered passkeys for a user, so the Security page can show real MFA posture
 * instead of guessing from local state (audit F29). Returns metadata only.
 */
export async function listUserPasskeys(
  userId: string,
): Promise<{ count: number; credentials: Array<{ id: string; createdAt: string }> }> {
  const creds = await repo.listCredentials(userId);
  return {
    count: creds.length,
    credentials: creds.map((c) => ({
      id: c.credentialId,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}

export async function getRegistrationOptions(userId: string, email: string) {
  const existing = await repo.listCredentials(userId);
  const options = await generateRegistrationOptions({
    rpName: config.webauthn.rpName,
    rpID: config.webauthn.rpId,
    userName: email,
    userID: new Uint8Array(Buffer.from(userId, 'utf8')),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.credentialId,
      transports: c.transports
        ? (c.transports.split(',') as Array<'usb' | 'ble' | 'nfc' | 'internal' | 'hybrid'>)
        : undefined,
    })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  });

  await repo.saveChallenge({
    userId,
    challenge: options.challenge,
    ceremony: 'registration',
    expiresAt: new Date(Date.now() + config.tokenTtl.webauthnChallengeSeconds * 1000),
  });
  return options;
}

export async function verifyRegistration(
  userId: string,
  response: RegistrationResponseJSON,
  ctx: ReqCtx,
): Promise<void> {
  const challenge = challengeFromResponse(response.response.clientDataJSON);
  const claimed = await repo.takeChallenge(challenge, 'registration');
  if (!claimed || claimed.userId !== userId) {
    throw badRequest('This passkey registration session has expired. Try again.');
  }

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: config.webauthn.origin,
    expectedRPID: config.webauthn.rpId,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw badRequest('We could not verify that passkey.');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  await repo.saveCredential({
    userId,
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports ? credential.transports.join(',') : null,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
  });

  await writeAudit({
    userId,
    actor: 'user',
    action: 'auth.passkey_registered',
    targetType: 'webauthn_credential',
    targetId: credential.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

export async function getAuthenticationOptions(email?: string) {
  let userId: string | null = null;
  let allowCredentials: Array<{ id: string }> | undefined;

  if (email) {
    const user = await repo.findUserByEmail(email);
    if (user) {
      userId = user.id;
      const creds = await repo.listCredentials(user.id);
      allowCredentials = creds.map((c) => ({ id: c.credentialId }));
    }
  }

  const options = await generateAuthenticationOptions({
    rpID: config.webauthn.rpId,
    allowCredentials,
    userVerification: 'preferred',
  });

  await repo.saveChallenge({
    userId,
    challenge: options.challenge,
    ceremony: 'authentication',
    expiresAt: new Date(Date.now() + config.tokenTtl.webauthnChallengeSeconds * 1000),
  });
  return options;
}

export async function verifyAuthentication(
  response: AuthenticationResponseJSON,
  ctx: ReqCtx,
): Promise<{ userId: string; session: CreatedSession }> {
  const challenge = challengeFromResponse(response.response.clientDataJSON);
  const claimed = await repo.takeChallenge(challenge, 'authentication');
  if (!claimed) throw unauthorized('This sign-in session has expired. Try again.');

  const credential = await repo.getCredentialByCredentialId(response.id);
  if (!credential) throw unauthorized('Unrecognized passkey.');

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: config.webauthn.origin,
    expectedRPID: config.webauthn.rpId,
    credential: {
      id: credential.credentialId,
      publicKey: new Uint8Array(Buffer.from(credential.publicKey, 'base64url')),
      counter: credential.counter,
      transports: credential.transports
        ? (credential.transports.split(',') as Array<
            'usb' | 'ble' | 'nfc' | 'internal' | 'hybrid'
          >)
        : undefined,
    },
  });

  if (!verification.verified) throw unauthorized('Passkey verification failed.');

  await repo.updateCredentialCounter(
    credential.credentialId,
    verification.authenticationInfo.newCounter,
  );

  // Same rule as password login: a suspended account or one scheduled for deletion
  // gets no session (scheduling revoked them all; a new one must not be minted).
  const owner = await repo.findUserById(credential.userId);
  if (!owner || owner.accountStatus !== 'active') throw unauthorized('This account is not active.');

  const session = await createSession(credential.userId, ctx);
  await writeAudit({
    userId: credential.userId,
    actor: 'user',
    action: 'auth.passkey_login',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return { userId: credential.userId, session };
}
