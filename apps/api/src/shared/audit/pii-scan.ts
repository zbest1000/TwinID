/**
 * Test/ops helper: scan audit rows for a known person's personal data.
 *
 * Audit rows are retained after account deletion (the HMAC chain cannot be edited), so
 * they must never contain an email address, phone digits, a street address or a name.
 * Given the subject's known values, this reports every audit field that contains one.
 * Used by the smoke run (over everything it wrote) and by unit tests.
 *
 * `ipAddress` and `userAgent` are recorded on purpose (the Privacy Policy says so) and
 * are only checked for the subject's email/name/address, not for digit fragments.
 */

export interface AuditRowLike {
  seq?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  justification?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface PersonalDataSubject {
  emails?: string[];
  /** Any formatting; compared on digits (full national number, last 7, last 4). */
  phones?: string[];
  /** Street lines, e.g. "412 Oak Hollow Dr". The street name alone is checked too. */
  streetAddresses?: string[];
  /** Full names or other free-text identifiers (case-insensitive). */
  names?: string[];
}

export interface PersonalDataHit {
  seq: number | null;
  action: string;
  field: string;
  kind: 'email' | 'phone' | 'address' | 'name';
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_HEX_RE = /\b[0-9a-f]{24,}\b/gi;

/** Row ids and hashes are random hex; they can contain any digit run by chance. */
function withoutIds(text: string): string {
  return text.replace(UUID_RE, ' ').replace(LONG_HEX_RE, ' ');
}

function phoneFragments(phone: string): string[] {
  const digits = phone.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (national.length < 7) return [];
  return Array.from(new Set([national, national.slice(-7), national.slice(-4)]));
}

/** Street line → [full line, street name without the house number]. */
function addressFragments(line: string): string[] {
  const full = line.trim().toLowerCase();
  const street = full.replace(/^\s*\d+[a-z]?\s+/, '').replace(/\s+(dr|st|ave|rd|ln|blvd|ct|way)\.?$/, '');
  return Array.from(new Set([full, street].filter((s) => s.length >= 4)));
}

export function findPersonalDataInAudit(
  rows: AuditRowLike[],
  subject: PersonalDataSubject,
): PersonalDataHit[] {
  const hits: PersonalDataHit[] = [];
  const emails = (subject.emails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const names = (subject.names ?? []).map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 3);
  const addresses = (subject.streetAddresses ?? []).flatMap(addressFragments);
  const phones = (subject.phones ?? []).flatMap(phoneFragments);

  for (const row of rows) {
    const fields: Array<[string, string | null | undefined]> = [
      ['action', row.action],
      ['targetType', row.targetType],
      ['targetId', row.targetId],
      ['justification', row.justification],
      ['ipAddress', row.ipAddress],
      ['userAgent', row.userAgent],
    ];
    for (const [field, raw] of fields) {
      if (!raw) continue;
      const lower = raw.toLowerCase();
      const push = (kind: PersonalDataHit['kind']) =>
        hits.push({ seq: row.seq ?? null, action: row.action, field, kind });

      if (emails.some((e) => lower.includes(e))) push('email');
      if (names.some((n) => lower.includes(n))) push('name');
      if (addresses.some((a) => lower.includes(a))) push('address');
      if (field !== 'ipAddress' && field !== 'userAgent' && phones.length) {
        const digits = withoutIds(raw).replace(/\D/g, '');
        if (phones.some((p) => digits.includes(p))) push('phone');
      }
    }
  }
  return hits;
}
