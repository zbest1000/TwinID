import { assertSelfProfile, assertTextOnlyExtraction } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './identity.repo.js';
import { getMyIdentity } from './identity.service.js';
import { extractEmails } from './email-extract.js';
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
  // Own businesses / properties (e.g. re-importing a TwinID export). Skip exact repeats.
  const existingBiz = new Set(
    (await repo.listBusinesses(id)).map((b) => `${b.legalName.toLowerCase()}|${b.state ?? ''}`),
  );
  for (const biz of input.businesses ?? []) {
    const key = `${biz.legalName.toLowerCase()}|${biz.state ?? ''}`;
    if (existingBiz.has(key)) continue;
    existingBiz.add(key);
    await repo.addBusiness(id, biz);
  }
  const existingProps = new Set(
    (await repo.listProperties(id)).map((p) => `${p.addressLine1.toLowerCase()}|${p.city.toLowerCase()}`),
  );
  for (const prop of input.properties ?? []) {
    const key = `${prop.addressLine1.toLowerCase()}|${prop.city.toLowerCase()}`;
    if (existingProps.has(key)) continue;
    existingProps.add(key);
    await repo.addProperty(id, prop);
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

const PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

/** Text-only resume/CV parse → suggestions for the user to approve (no auto-save). */
export function parseText(text: string): { emails: string[]; phones: string[] } {
  assertTextOnlyExtraction('text'); // §3: never image/biometric extraction
  const emails = extractEmails(text);
  const phones = Array.from(new Set(text.match(PHONE_RE) ?? [])).map((p) => p.trim());
  return { emails: emails.slice(0, 25), phones: phones.slice(0, 25) };
}

// Matches both "University of Texas" (prefix) and "Stanford University" (suffix).
const SCHOOL_RE =
  /\b(?:(?:University|College|Institute|School|Academy)\s+of\s+[A-Z][\w.&'-]+(?:\s+[A-Z][\w.&'-]+){0,3}|[A-Z][\w.&'-]+(?:\s+[A-Z][\w.&'-]+){0,4}\s+(?:University|College|Institute|School|Academy))\b/g;
const EMPLOYER_RE =
  /\b[A-Z][\w.&'-]+(?:\s+[A-Z][\w.&'-]+){0,3}\s+(?:Inc|LLC|Corp|Corporation|Ltd|Co|Company|Technologies|Systems|Labs|Group|Solutions)\b\.?/g;
const YEAR_RE = /\b(?:19|20)\d{2}\b/g;

export interface ResumeSuggestions {
  names: string[];
  emails: string[];
  phones: string[];
  employers: string[];
  schools: string[];
  years: string[];
}

/**
 * Richer TEXT-ONLY resume parse (brief §2.1 #3): also surfaces likely name / employer
 * / school / year signals for the user to approve. Heuristic (no NLP dependency) and
 * deliberately conservative — everything is a SUGGESTION the user confirms, never an
 * auto-save, and image content is ignored (§3 guardrail).
 */
export function parseResumeText(text: string): ResumeSuggestions {
  assertTextOnlyExtraction('text');
  const base = parseText(text);
  const schools = Array.from(new Set((text.match(SCHOOL_RE) ?? []).map((s) => s.trim()))).slice(0, 10);
  const employers = Array.from(new Set((text.match(EMPLOYER_RE) ?? []).map((s) => s.replace(/\.$/, '').trim()))).slice(0, 10);
  const years = Array.from(new Set(text.match(YEAR_RE) ?? [])).slice(0, 20);
  // Name heuristic: the first non-empty line that is 2-3 capitalized words (resume
  // headers almost always lead with the person's name), excluding lines with digits/@.
  const names: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).slice(0, 8)) {
    if (!line || /[@\d]/.test(line)) continue;
    if (/^([A-Z][a-z'’-]+)(\s+[A-Z][a-z'’.-]+){1,2}$/.test(line)) {
      names.push(line);
      break;
    }
  }
  return { names, emails: base.emails, phones: base.phones, employers, schools, years };
}
