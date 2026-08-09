import { assertSelfProfile, assertTextOnlyExtraction } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './identity.repo.js';
import { getMyIdentity } from './identity.service.js';
import type { ImportIdentityInput } from './identity.schemas.js';

/**
 * Bulk import of identity signals (brief feature #3 + self-service data portability,
 * §12). JSON in; we create the identity if needed, then append signals. Resume text
 * parsing is TEXT-ONLY (guardrail) and returns suggestions for the user to approve —
 * it never auto-saves.
 */

export async function importSignals(userId: string, input: ImportIdentityInput, ctx: ReqCtx) {
  assertSelfProfile('self');
  let identity = await repo.getByUserId(userId);
  if (!identity) {
    identity = await repo.create(userId, {
      legalFirstName: input.legalFirstName ?? null,
      legalLastName: input.legalLastName ?? null,
      preferredName: input.preferredName ?? null,
    });
  }
  const id = identity.id;

  const existingEmails = new Set((await repo.listEmails(id)).map((e) => e.email.toLowerCase()));
  for (const email of input.emails ?? []) {
    if (existingEmails.has(email.toLowerCase())) continue;
    await repo.addEmail(id, { email, isPrimary: false, historical: false });
  }
  for (const value of input.usernames ?? []) {
    await repo.addAlias(id, { aliasType: 'username', value });
  }
  for (const phone of input.phones ?? []) {
    await repo.addPhone(id, { phoneNumber: phone, countryCode: 'US', isPrimary: false, historical: false });
  }
  for (const loc of input.cities ?? []) {
    await repo.addLocation(id, {
      city: loc.city,
      state: loc.state,
      country: 'US',
      current: false,
    });
  }
  for (const emp of input.employers ?? []) {
    await repo.addEmployer(id, { employerName: emp.employerName, title: emp.title, current: false });
  }
  for (const sch of input.schools ?? []) {
    await repo.addSchool(id, { schoolName: sch.schoolName, degree: sch.degree });
  }

  await writeAudit({
    userId,
    identityId: id,
    actor: 'user',
    action: 'identity.import',
    targetType: 'identity',
    targetId: id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return getMyIdentity(userId);
}

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

/** Text-only resume/CV parse → suggestions for the user to approve (no auto-save). */
export function parseText(text: string): { emails: string[]; phones: string[] } {
  assertTextOnlyExtraction('text'); // §3: never image/biometric extraction
  const emails = Array.from(new Set((text.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase())));
  const phones = Array.from(new Set(text.match(PHONE_RE) ?? [])).map((p) => p.trim());
  return { emails: emails.slice(0, 25), phones: phones.slice(0, 25) };
}
