import { config } from '../../config.js';
import type { EmailMessage } from '../../shared/providers/interfaces.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';

/**
 * Transactional auth emails. Copy is run through the removal-guarantee guardrail
 * (§3/§14) so we can never ship a promise we don't make — even in an email.
 */

function guard(message: EmailMessage): EmailMessage {
  assertNoRemovalGuarantee(`${message.subject}\n${message.text}`);
  return message;
}

export function verificationEmail(to: string, rawToken: string): EmailMessage {
  const link = `${config.webBaseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  return guard({
    to,
    subject: 'Verify your TwinID email',
    text: `Welcome to TwinID.\n\nConfirm your email to activate your account:\n${link}\n\nThis link expires in 24 hours. If you didn't sign up, ignore this email.`,
    html: `<p>Welcome to TwinID.</p><p>Confirm your email to activate your account:</p><p><a href="${link}">Verify my email</a></p><p style="color:#666">This link expires in 24 hours. If you didn't sign up, ignore this email.</p>`,
  });
}

export function passwordResetEmail(to: string, rawToken: string): EmailMessage {
  const link = `${config.webBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
  return guard({
    to,
    subject: 'Reset your TwinID password',
    text: `We received a request to reset your TwinID password.\n\nReset it here:\n${link}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore it — your password won't change.`,
    html: `<p>We received a request to reset your TwinID password.</p><p><a href="${link}">Reset my password</a></p><p style="color:#666">This link expires in 1 hour. If you didn't request this, you can ignore it — your password won't change.</p>`,
  });
}
