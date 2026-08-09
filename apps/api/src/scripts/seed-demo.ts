/**
 * Seeds a ready-to-use demo account so anyone can sign in and explore without
 * registering or verifying email. Idempotent: re-running resets the password and
 * keeps the account verified. Run: pnpm --filter @twinid/api seed:demo
 *
 * Encrypted fields (phone) round-trip because the seed and the API share the fixed
 * FIELD_ENCRYPTION_KEY from apps/api/.env.
 */
import 'dotenv/config';
import './force-mock-providers.js'; // seed on mock — never spends real API quota
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import * as identityRepo from '../modules/identity/identity.repo.js';
import * as consentRepo from '../modules/consent/consent.repo.js';
import * as discoveryService from '../modules/discovery/discovery.service.js';
import * as discoveryRepo from '../modules/discovery/discovery.repo.js';
import * as findingsService from '../modules/discovery/findings.service.js';
import * as actionsService from '../modules/actions/actions.service.js';
import * as verificationService from '../modules/verification/verification.service.js';
import * as removalService from '../modules/removal/removal.service.js';

export const DEMO_EMAIL = 'demo@twinid.app';
export const DEMO_PASSWORD = 'TwinID-demo-2026';

async function main() {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });

  const existing = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, DEMO_EMAIL))
    .limit(1);

  let userId: string;
  if (existing[0]) {
    userId = existing[0].id;
    await db
      .update(schema.users)
      .set({
        passwordHash,
        emailVerifiedAt: new Date(),
        accountStatus: 'active',
        // Demo/showcase account: admin role so all features (incl. Admin + Labeling)
        // are explorable from one login. Real end-users are 'owner'.
        role: 'admin',
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, userId));
    console.log('↻ demo user already existed — password reset, kept verified');
  } else {
    const inserted = await db
      .insert(schema.users)
      .values({ email: DEMO_EMAIL, passwordHash, emailVerifiedAt: new Date(), role: 'admin' })
      .returning();
    userId = inserted[0]!.id;
    await db
      .insert(schema.userProfiles)
      .values({ userId, displayName: 'Dana Rivera', onboardingStatus: 'identity_signals_ready' });
    console.log('✓ created demo user');
  }

  // Seed a rich identity only if there isn't one yet (keeps re-runs idempotent).
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) {
    const created = await identityRepo.create(userId, {
      legalFirstName: 'Dana',
      legalLastName: 'Rivera',
      preferredName: 'Dana',
    });
    await identityRepo.addEmail(created.id, {
      email: 'dana.rivera@northwind.example',
      isPrimary: true,
      historical: false,
    });
    await identityRepo.addEmail(created.id, {
      email: 'dana@personal.example',
      isPrimary: false,
      historical: true,
    });
    await identityRepo.addAlias(created.id, { aliasType: 'username', value: 'd_rivera' });
    await identityRepo.addLocation(created.id, {
      city: 'Austin',
      state: 'TX',
      country: 'US',
      current: true,
    });
    await identityRepo.addEmployer(created.id, {
      employerName: 'Northwind Labs',
      title: 'Staff Engineer',
      current: true,
    });
    await identityRepo.addPhone(created.id, {
      phoneNumber: '+15125550199',
      countryCode: 'US',
      isPrimary: true,
      historical: false,
    });
    await consentRepo.setGrant(userId, 'search_engines', true);
    await consentRepo.setGrant(userId, 'breach', true);
    await consentRepo.setGrant(userId, 'data_brokers', true);
    console.log('✓ seeded identity (6 signals) + consent');
  } else {
    console.log('↻ identity already present — left as-is');
  }

  // Ensure the demo has findings so the dashboard + findings page look alive.
  const ident = await identityRepo.getByUserId(userId);
  if (ident) {
    const stats = await discoveryRepo.findingStats(ident.id);
    if (stats.total === 0) {
      const summary = await discoveryService.scanNow(userId, {});
      // Confirm the riskiest findings as "mine" so exposure + actions look realistic.
      const findings = (await findingsService.list(userId, {}))
        .slice()
        .sort((a, b) => b.riskScore - a.riskScore);
      const mine = findings.slice(0, 3);
      for (const f of mine) await findingsService.setOwnership(userId, f.id, 'mine', {});

      // Take the top finding through a full removal → verify so Actions is populated.
      // Agent submission only applies to brokers (they have an opt-out contact).
      const brokerForRemoval = findings.find((f) => f.sourceType === 'broker');
      if (brokerForRemoval) {
        await findingsService.setOwnership(userId, brokerForRemoval.id, 'mine', {});
        const action = await actionsService.createAction(userId, brokerForRemoval.id, 'request_removal', {});
        await actionsService.approve(userId, action.id, {});
        // Authorize TwinID as agent, submit on behalf, and simulate a broker reply so
        // the demo shows the full agent-assisted flow + correspondence.
        await removalService.authorize(userId, { authorizedName: 'Dana Rivera', ccClient: true }, {});
        await removalService.submitOnBehalf(userId, action.id, {});
        const outbound = await db
          .select()
          .from(schema.removalMessages)
          .where(eq(schema.removalMessages.actionId, action.id))
          .limit(1);
        const token = outbound[0]?.replyToken;
        if (token) {
          await removalService.handleInbound({
            to: `removals+${token}@reply.twinid.example`,
            from: 'privacy@spokeo.com',
            subject: 'Re: Personal information removal request',
            text: 'Thank you. We have processed your request and removed the matching record from our database.',
          });
        }
        await verificationService.start(userId, brokerForRemoval.id, {});
      }
      // Put a second finding into "monitor".
      if (mine[1]) await actionsService.createAction(userId, mine[1].id, 'monitor', {});

      console.log(`✓ ran demo discovery scan — ${summary.found} findings, 1 removed + verified`);
    } else {
      console.log(`↻ demo already has ${stats.total} findings — left as-is`);
    }
  }

  console.log('\n────────────────────────────────────');
  console.log('  Demo account ready. Sign in with:');
  console.log(`    email:    ${DEMO_EMAIL}`);
  console.log(`    password: ${DEMO_PASSWORD}`);
  console.log('────────────────────────────────────\n');
  process.exit(0);
}

// Only run when executed directly — safe to import (e.g. by shots.ts) for the constants.
if (process.argv[1] && /seed-demo\.(ts|js)$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
