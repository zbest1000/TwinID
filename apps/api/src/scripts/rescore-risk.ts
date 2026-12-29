/**
 * Re-score stored findings with the current risk model (modules/discovery/risk.ts).
 *
 * Findings keep the sub-scores + explanation computed when they were first saved, so a
 * change to the risk model only affects NEW findings. This re-derives risk for existing
 * ones from what was stored (title, snippet, matched signals) plus the owner's own phone
 * numbers, then refreshes each identity's exposure score. Idempotent; confidence,
 * ownership and status are untouched.
 *
 *   pnpm --filter @twinid/api exec tsx src/scripts/rescore-risk.ts            # everyone
 *   pnpm --filter @twinid/api exec tsx src/scripts/rescore-risk.ts a@b.com    # one account
 */
import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import type { MatchedSignal } from '@twinid/shared';
import { deriveRisk } from '../modules/discovery/risk.js';
import * as identityRepo from '../modules/identity/identity.repo.js';
import * as exposureService from '../modules/exposure/exposure.service.js';

const ENTITY_TO_SIGNAL: Record<string, MatchedSignal['type']> = {
  email: 'email_exact',
  phone: 'phone_exact',
  username: 'username_unique',
  name: 'name_full',
  employer: 'employer',
  location: 'location_city',
  school: 'school',
  address: 'address_exact', // stored masked; detection uses knownAddresses instead
  business: 'business_name',
};

async function main() {
  const email = process.argv[2];
  const identities = email
    ? await db
        .select({ id: schema.identities.id })
        .from(schema.identities)
        .innerJoin(schema.users, eq(schema.users.id, schema.identities.userId))
        .where(eq(schema.users.email, email.toLowerCase()))
    : await db.select({ id: schema.identities.id }).from(schema.identities);

  let rescored = 0;
  let changed = 0;
  for (const identity of identities) {
    const phones = (await identityRepo.listPhones(identity.id)).map((p) => p.phoneNumber);
    const addresses = (await identityRepo.listProperties(identity.id)).map((p) => p.addressLine1);
    const findings = await db.select().from(schema.findings).where(eq(schema.findings.identityId, identity.id));
    if (findings.length === 0) continue;
    const entities = await db
      .select()
      .from(schema.findingEntities)
      .where(inArray(schema.findingEntities.findingId, findings.map((f) => f.id)));

    for (const f of findings) {
      const signals: MatchedSignal[] = entities
        .filter((e) => e.findingId === f.id && ENTITY_TO_SIGNAL[e.entityType])
        .map((e) => ({ type: ENTITY_TO_SIGNAL[e.entityType]!, value: e.entityValue }));
      const risk = deriveRisk({
        sourceType: f.contentType ?? 'search_engine',
        signals,
        knownPhones: phones,
        knownAddresses: addresses,
        text: `${f.title ?? ''} ${f.snippet ?? ''}`,
      });
      const values = {
        privacyRisk: risk.privacy,
        securityRisk: risk.security,
        reputationRisk: risk.reputation,
        employmentRisk: risk.employment,
        familyRisk: risk.family,
        executiveRisk: risk.executive,
        overallRisk: risk.overall,
        explanation: risk.explanation,
        updatedAt: new Date(),
      };
      await db.transaction(async (tx) => {
        const updated = await tx
          .update(schema.riskScores)
          .set(values)
          .where(eq(schema.riskScores.findingId, f.id))
          .returning({ id: schema.riskScores.id });
        if (updated.length === 0) await tx.insert(schema.riskScores).values({ findingId: f.id, ...values });
        if (f.riskScore !== risk.overall) {
          await tx
            .update(schema.findings)
            .set({ riskScore: risk.overall, updatedAt: new Date() })
            .where(eq(schema.findings.id, f.id));
        }
      });
      rescored += 1;
      if (f.riskScore !== risk.overall) changed += 1;
    }
    const exposure = await exposureService.recompute(identity.id);
    console.log(`✓ identity ${identity.id}: ${findings.length} findings re-scored, exposure ${exposure.score}`);
  }
  console.log(`Done: ${rescored} findings re-scored (${changed} changed composite risk).`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
