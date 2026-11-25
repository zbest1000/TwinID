/**
 * Seeds a ready-to-use demo account so anyone can sign in and explore without
 * registering or verifying email. Idempotent AND resumable: re-running resets the
 * password, keeps the account verified, and completes any seeding step an earlier
 * (interrupted) run did not reach. Run: pnpm --filter @twinid/api seed:demo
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
import * as removalRepo from '../modules/removal/removal.repo.js';
import * as actionsRepo from '../modules/actions/actions.repo.js';
import { config } from '../config.js';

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
  //
  // RESUMABLE: every step below checks what already exists and only does what is
  // missing. A run that died half-way (or ran while a feature gate was off) is simply
  // completed by the next run, instead of leaving a half-seeded account that a re-run
  // mistakes for a finished one.
  const ident = await identityRepo.getByUserId(userId);
  if (ident) {
    // 1. Scan (only if the account has no findings at all).
    const stats = await discoveryRepo.findingStats(ident.id);
    if (stats.total === 0) {
      const summary = await discoveryService.scanNow(userId, {});
      console.log(`✓ ran demo discovery scan — ${summary.found} findings`);
    } else {
      console.log(`↻ demo already has ${stats.total} findings — scan skipped`);
    }

    const byRisk = async () =>
      (await findingsService.list(userId, {})).slice().sort((a, b) => b.riskScore - a.riskScore);
    let findings = await byRisk();

    // 2. Confirm the riskiest findings as "mine" so exposure + actions look realistic.
    if (!findings.some((f) => f.ownershipStatus === 'mine')) {
      for (const f of findings.slice(0, 3)) await findingsService.setOwnership(userId, f.id, 'mine', {});
      findings = await byRisk();
      console.log('✓ confirmed the top 3 findings as "mine"');
    } else {
      console.log('↻ findings already confirmed as "mine" — left as-is');
    }

    // 3. Take one broker finding through removal → verify so Actions is populated.
    // Agent submission only applies to brokers (they have an opt-out contact).
    const showcased = findings.some((f) => f.findingStatus === 'removed' || f.findingStatus === 'reappeared');
    const brokerForRemoval = findings.find((f) => f.sourceType === 'broker');
    if (showcased) {
      console.log('↻ removal showcase already present — left as-is');
    } else if (brokerForRemoval) {
      if (brokerForRemoval.ownershipStatus !== 'mine') {
        await findingsService.setOwnership(userId, brokerForRemoval.id, 'mine', {});
      }
      const existingAction = await actionsRepo.actionForFinding(brokerForRemoval.id);
      const action =
        existingAction && existingAction.actionType === 'request_removal'
          ? existingAction
          : await actionsService.createAction(userId, brokerForRemoval.id, 'request_removal', {});
      if (!existingAction?.userApproved) await actionsService.approve(userId, action.id, {});

      if (config.removal.agentSubmissionEnabled) {
        // Authorize TwinID as agent, submit on behalf, and simulate a broker reply so
        // the demo shows the full agent-assisted flow + correspondence.
        await removalService.authorize(userId, { authorizedName: 'Dana Rivera', ccClient: true }, {});
        let messages = await removalRepo.listMessages(action.id);
        if (!messages.some((m) => m.direction === 'outbound')) {
          await removalService.submitOnBehalf(userId, action.id, {});
          messages = await removalRepo.listMessages(action.id);
        }
        const token = messages.find((m) => m.direction === 'outbound')?.replyToken;
        if (token && !messages.some((m) => m.direction === 'inbound')) {
          await removalService.handleInbound({
            to: `removals+${token}@${config.removal.replyDomain}`,
            from: 'privacy@spokeo.com',
            subject: 'Re: Personal information removal request',
            text: 'Thank you. We have processed your request and removed the matching record from our database.',
          });
        }
        console.log('✓ removal submitted on behalf + broker reply recorded');
      } else {
        console.log(
          '↷ SKIPPED agent-assisted submission + broker reply: REMOVAL_AGENT_SUBMISSION_ENABLED is off. ' +
            'The demo keeps the user-sends removal flow; re-run with the flag on to add the correspondence.',
        );
      }
      await verificationService.start(userId, brokerForRemoval.id, {});
      console.log('✓ removal showcase: 1 broker finding removed + verified');
    }

    // 4. Put a second confirmed finding into "monitor".
    const monitorTarget = findings.filter((f) => f.ownershipStatus === 'mine' && f.id !== brokerForRemoval?.id)[1];
    if (monitorTarget && !(await actionsRepo.actionForFinding(monitorTarget.id))) {
      await actionsService.createAction(userId, monitorTarget.id, 'monitor', {});
      console.log('✓ put one finding into "monitor"');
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
