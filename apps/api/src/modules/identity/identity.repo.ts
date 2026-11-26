import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { decryptField, encryptField } from '../../shared/crypto/field-encryption.js';

/**
 * DB access for the identity module. [ENC] fields — identities.date_of_birth,
 * identity_phones.phone_number and identity_properties.address_line1 — are encrypted
 * on write / decrypted on read here.
 */

export interface IdentityView {
  id: string;
  userId: string;
  legalFirstName: string | null;
  legalMiddleName: string | null;
  legalLastName: string | null;
  preferredName: string | null;
  dateOfBirth: string | null; // decrypted
}

type IdentityFields = {
  legalFirstName?: string | null;
  legalMiddleName?: string | null;
  legalLastName?: string | null;
  preferredName?: string | null;
  dateOfBirth?: string | null;
};

function toView(row: typeof schema.identities.$inferSelect): IdentityView {
  return {
    id: row.id,
    userId: row.userId,
    legalFirstName: row.legalFirstName,
    legalMiddleName: row.legalMiddleName,
    legalLastName: row.legalLastName,
    preferredName: row.preferredName,
    dateOfBirth: row.dateOfBirth ? decryptField(row.dateOfBirth) : null,
  };
}

export async function getByUserId(userId: string): Promise<IdentityView | null> {
  const rows = await db
    .select()
    .from(schema.identities)
    .where(eq(schema.identities.userId, userId))
    .limit(1);
  return rows[0] ? toView(rows[0]) : null;
}

export async function getById(id: string): Promise<IdentityView | null> {
  const rows = await db
    .select()
    .from(schema.identities)
    .where(eq(schema.identities.id, id))
    .limit(1);
  return rows[0] ? toView(rows[0]) : null;
}

export async function create(userId: string, fields: IdentityFields): Promise<IdentityView> {
  const rows = await db
    .insert(schema.identities)
    .values({
      userId,
      profileType: 'self',
      legalFirstName: fields.legalFirstName ?? null,
      legalMiddleName: fields.legalMiddleName ?? null,
      legalLastName: fields.legalLastName ?? null,
      preferredName: fields.preferredName ?? null,
      dateOfBirth: fields.dateOfBirth ? encryptField(fields.dateOfBirth) : null,
    })
    .returning();
  return toView(rows[0]!);
}

/**
 * Partial update: a key that is absent is left alone; an explicit null (or empty
 * string) clears it. It used to null every omitted field, so a client that sent only
 * the name silently wiped the middle name and date of birth.
 */
export async function update(id: string, fields: IdentityFields): Promise<IdentityView | null> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  const has = (k: keyof IdentityFields) => Object.prototype.hasOwnProperty.call(fields, k) && fields[k] !== undefined;
  if (has('legalFirstName')) set.legalFirstName = fields.legalFirstName || null;
  if (has('legalMiddleName')) set.legalMiddleName = fields.legalMiddleName || null;
  if (has('legalLastName')) set.legalLastName = fields.legalLastName || null;
  if (has('preferredName')) set.preferredName = fields.preferredName || null;
  if (has('dateOfBirth')) set.dateOfBirth = fields.dateOfBirth ? encryptField(fields.dateOfBirth) : null;
  const rows = await db
    .update(schema.identities)
    .set(set)
    .where(eq(schema.identities.id, id))
    .returning();
  return rows[0] ? toView(rows[0]) : null;
}

// ── Sub-resources ─────────────────────────────────────────────────────────────

export async function addAlias(identityId: string, v: { aliasType: 'nickname' | 'previous_name' | 'username' | 'handle'; value: string }) {
  const rows = await db.insert(schema.identityAliases).values({ identityId, ...v }).returning();
  return rows[0]!;
}
export async function listAliases(identityId: string) {
  return db.select().from(schema.identityAliases).where(eq(schema.identityAliases.identityId, identityId));
}

export async function addEmail(identityId: string, v: { email: string; isPrimary: boolean; historical: boolean }) {
  const rows = await db.insert(schema.identityEmails).values({ identityId, ...v }).returning();
  return rows[0]!;
}
export async function listEmails(identityId: string) {
  return db.select().from(schema.identityEmails).where(eq(schema.identityEmails.identityId, identityId));
}

export async function addPhone(
  identityId: string,
  v: { phoneNumber: string; countryCode: string; isPrimary: boolean; historical: boolean },
  opts: { id?: string } = {},
) {
  const rows = await db
    .insert(schema.identityPhones)
    .values({
      ...(opts.id ? { id: opts.id } : {}),
      identityId,
      ...v,
      phoneNumber: encryptField(v.phoneNumber),
    })
    .returning();
  const row = rows[0]!;
  return { ...row, phoneNumber: decryptField(row.phoneNumber) };
}
export async function listPhones(identityId: string) {
  const rows = await db.select().from(schema.identityPhones).where(eq(schema.identityPhones.identityId, identityId));
  return rows.map((r) => ({ ...r, phoneNumber: decryptField(r.phoneNumber) }));
}

export async function addLocation(
  identityId: string,
  v: { city: string; state?: string; country: string; current: boolean; startDate?: string; endDate?: string },
) {
  const rows = await db
    .insert(schema.identityLocations)
    .values({
      identityId,
      city: v.city,
      state: v.state ?? null,
      country: v.country,
      current: v.current,
      startDate: v.startDate ?? null,
      endDate: v.endDate ?? null,
    })
    .returning();
  return rows[0]!;
}
export async function listLocations(identityId: string) {
  return db.select().from(schema.identityLocations).where(eq(schema.identityLocations.identityId, identityId));
}

export async function addEmployer(
  identityId: string,
  v: { employerName: string; title?: string; current: boolean; startDate?: string; endDate?: string },
) {
  const rows = await db
    .insert(schema.identityEmployers)
    .values({
      identityId,
      employerName: v.employerName,
      title: v.title ?? null,
      current: v.current,
      startDate: v.startDate ?? null,
      endDate: v.endDate ?? null,
    })
    .returning();
  return rows[0]!;
}
export async function listEmployers(identityId: string) {
  return db.select().from(schema.identityEmployers).where(eq(schema.identityEmployers.identityId, identityId));
}

export async function addSchool(
  identityId: string,
  v: { schoolName: string; degree?: string; startDate?: string; endDate?: string },
) {
  const rows = await db
    .insert(schema.identitySchools)
    .values({
      identityId,
      schoolName: v.schoolName,
      degree: v.degree ?? null,
      startDate: v.startDate ?? null,
      endDate: v.endDate ?? null,
    })
    .returning();
  return rows[0]!;
}
export async function listSchools(identityId: string) {
  return db.select().from(schema.identitySchools).where(eq(schema.identitySchools.identityId, identityId));
}

export interface BusinessValue {
  legalName: string;
  dbaName?: string;
  state?: string;
  entityType?: string;
  role?: string;
  usesHomeAddress?: boolean;
  website?: string;
}

export async function addBusiness(identityId: string, v: BusinessValue) {
  const rows = await db
    .insert(schema.identityBusinesses)
    .values({
      identityId,
      legalName: v.legalName,
      dbaName: v.dbaName ?? null,
      state: v.state ?? null,
      entityType: v.entityType ?? null,
      role: v.role ?? null,
      usesHomeAddress: v.usesHomeAddress ?? null,
      website: v.website ?? null,
    })
    .returning();
  return rows[0]!;
}
export async function listBusinesses(identityId: string) {
  return db.select().from(schema.identityBusinesses).where(eq(schema.identityBusinesses.identityId, identityId));
}

export interface PropertyValue {
  addressLine1: string;
  city: string;
  state?: string;
  postalCode?: string;
  relationship: string;
  isPrimaryResidence: boolean;
}

/** addressLine1 is [ENC]: encrypted here on write, decrypted on read. Never log it. */
export async function addProperty(identityId: string, v: PropertyValue) {
  const rows = await db
    .insert(schema.identityProperties)
    .values({
      identityId,
      addressLine1: encryptField(v.addressLine1),
      city: v.city,
      state: v.state ?? null,
      postalCode: v.postalCode ?? null,
      relationship: v.relationship,
      isPrimaryResidence: v.isPrimaryResidence,
    })
    .returning();
  const row = rows[0]!;
  return { ...row, addressLine1: decryptField(row.addressLine1) };
}
export async function listProperties(identityId: string) {
  const rows = await db
    .select()
    .from(schema.identityProperties)
    .where(eq(schema.identityProperties.identityId, identityId));
  return rows.map((r) => ({ ...r, addressLine1: decryptField(r.addressLine1) }));
}

/** Generic sub-resource delete, scoped to the owning identity so we can't delete across identities. */
export type SubTable =
  | 'aliases'
  | 'emails'
  | 'phones'
  | 'locations'
  | 'employers'
  | 'schools'
  | 'businesses'
  | 'properties';
export const SUB_TABLES = {
  aliases: schema.identityAliases,
  emails: schema.identityEmails,
  phones: schema.identityPhones,
  locations: schema.identityLocations,
  employers: schema.identityEmployers,
  schools: schema.identitySchools,
  businesses: schema.identityBusinesses,
  properties: schema.identityProperties,
} as const;

export async function deleteSubResource(
  table: SubTable,
  identityId: string,
  itemId: string,
): Promise<boolean> {
  const t = SUB_TABLES[table];
  const rows = await db
    .delete(t)
    .where(and(eq(t.id, itemId), eq(t.identityId, identityId)))
    .returning({ id: t.id });
  return rows.length > 0;
}

/**
 * Count distinct identifying signals (§2.2 funnel: ">=3 signals"). A complete name
 * counts once; every alias/email/phone/location/employer/school counts individually,
 * and so does every business and every property (each is a separate thing we search
 * for). Rows are counted without decrypting (the property street line is [ENC]).
 */
export async function signalCount(identityId: string): Promise<number> {
  const identity = await getById(identityId);
  const hasName = !!(identity?.legalFirstName && identity?.legalLastName);
  const count = async (t: (typeof SUB_TABLES)[SubTable]) => {
    const rows = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(eq(t.identityId, identityId));
    return Number(rows[0]?.n ?? 0);
  };
  const counts = await Promise.all(Object.values(SUB_TABLES).map((t) => count(t)));
  return (hasName ? 1 : 0) + counts.reduce((a, b) => a + b, 0);
}

// ── Onboarding flag (used to emit the funnel event exactly once) ───────────────

export async function getOnboardingStatus(userId: string): Promise<string | null> {
  const rows = await db
    .select({ s: schema.userProfiles.onboardingStatus })
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  return rows[0]?.s ?? null;
}

export async function setOnboardingStatus(userId: string, status: string): Promise<void> {
  await db
    .update(schema.userProfiles)
    .set({ onboardingStatus: status, updatedAt: new Date() })
    .where(eq(schema.userProfiles.userId, userId));
}

// ── Identity documents (resume/CV) — parsed_text is [ENC] ──────────────────────

export interface DocumentView {
  id: string;
  documentType: string;
  fileUrl: string | null;
  extractionStatus: string;
  createdAt: Date;
}

export async function addDocument(
  identityId: string,
  input: { documentType: string; fileUrl: string | null; parsedText: string | null; extractionStatus: string },
) {
  const rows = await db
    .insert(schema.identityDocuments)
    .values({
      identityId,
      documentType: input.documentType,
      fileUrl: input.fileUrl,
      // Parsed résumé text can contain personal data → encrypt at rest (§6 [ENC]).
      parsedText: input.parsedText ? encryptField(input.parsedText) : null,
      extractionStatus: input.extractionStatus,
    })
    .returning();
  return rows[0]!;
}

export async function listDocuments(identityId: string): Promise<DocumentView[]> {
  const rows = await db
    .select()
    .from(schema.identityDocuments)
    .where(eq(schema.identityDocuments.identityId, identityId));
  return rows.map((r) => ({
    id: r.id,
    documentType: r.documentType,
    fileUrl: r.fileUrl,
    extractionStatus: r.extractionStatus,
    createdAt: r.createdAt,
  }));
}

export async function getDocument(identityId: string, id: string) {
  const rows = await db
    .select()
    .from(schema.identityDocuments)
    .where(and(eq(schema.identityDocuments.id, id), eq(schema.identityDocuments.identityId, identityId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteDocument(identityId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(schema.identityDocuments)
    .where(and(eq(schema.identityDocuments.id, id), eq(schema.identityDocuments.identityId, identityId)))
    .returning({ id: schema.identityDocuments.id });
  return rows.length > 0;
}
