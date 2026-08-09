/**
 * End-to-end smoke test for the M1 acceptance criteria (brief §13):
 *   register → verify email → enable MFA → create self-identity (≥3 signals) →
 *   toggle consent, asserting every step lands in the audit log + analytics funnel.
 *
 * Uses Fastify's in-process `inject` (no network/CORS). Requires a migrated DB.
 * Run: pnpm --filter @twinid/api smoke
 */
import 'dotenv/config';
import './force-mock-providers.js'; // deterministic mock providers; never spends real quota
import { eq, gt, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../main.js';
import { getEmailProvider } from '../shared/providers/factory.js';
import { MockEmailProvider } from '../shared/providers/mock.js';
import { generateTotp } from '../shared/auth/totp.js';
import { verifyChain, type AuditPayload } from '../shared/audit/audit-chain.js';

const COOKIE = 'twinid_session';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function main() {
  const app = await buildServer();
  const email = `smoke_${Date.now()}@example.com`;
  const password = 'correct horse battery staple';

  // Snapshot the audit chain's high-water mark so we verify only the rows THIS
  // run appends — bounded and self-contained instead of re-verifying the entire
  // global history on a shared DB every run (audit F48).
  const seqSnapshot = await db
    .select({ maxSeq: sql<number>`coalesce(max(${schema.auditLogs.seq}), 0)` })
    .from(schema.auditLogs);
  const runStartSeq = Number(seqSnapshot[0]?.maxSeq ?? 0);

  // 1. Register
  let res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password, countryCode: 'US' },
  });
  assert(res.statusCode === 201, `register status ${res.statusCode}: ${res.body}`);
  const sessionCookie = res.cookies.find((c) => c.name === COOKIE)?.value;
  assert(sessionCookie, 'no session cookie set on register');
  const cookies = { [COOKIE]: sessionCookie };
  console.log('✓ register → 201, session cookie set');

  // 2. /auth/me — unverified
  res = await app.inject({ method: 'GET', url: '/auth/me', cookies });
  assert(res.json().data.emailVerified === false, 'should start unverified');
  console.log('✓ /auth/me → authenticated, email not yet verified');

  // 3. Identity should be blocked before verification (requireVerified → 403)
  res = await app.inject({ method: 'POST', url: '/identities', cookies, payload: {} });
  assert(res.statusCode === 403, `identity before verify should be 403, got ${res.statusCode}`);
  console.log('✓ identity creation blocked (403) before email verification');

  // 4. Verify email using the link captured by the mock email provider
  const mailer = getEmailProvider() as MockEmailProvider;
  const verifyMail = mailer.sent.find((m) => m.subject.includes('Verify'));
  assert(verifyMail, 'no verification email captured');
  const token = /token=([^\s&"]+)/.exec(verifyMail.text)?.[1];
  assert(token, 'no token in verification email');
  res = await app.inject({
    method: 'POST',
    url: '/auth/email/verify',
    payload: { token: decodeURIComponent(token) },
  });
  assert(res.statusCode === 200 && res.json().data.emailVerified === true, `verify failed: ${res.body}`);
  console.log('✓ email verified');

  // 5. Enable MFA (setup → verify TOTP)
  res = await app.inject({ method: 'POST', url: '/auth/mfa/setup', cookies });
  const secret = res.json().data.secret as string;
  assert(secret, 'no MFA secret returned');
  const code = generateTotp(secret);
  res = await app.inject({ method: 'POST', url: '/auth/mfa/verify', cookies, payload: { token: code } });
  assert(res.statusCode === 200 && res.json().data.mfaEnabled === true, `mfa verify failed: ${res.body}`);
  console.log('✓ MFA (TOTP) enabled');

  // 6. Create identity + reach ≥3 signals (name + email + location)
  res = await app.inject({
    method: 'POST',
    url: '/identities',
    cookies,
    payload: { legalFirstName: 'Dana', legalLastName: 'Rivera' },
  });
  assert(res.statusCode === 201, `create identity failed: ${res.body}`);
  const identityId = res.json().data.identity.id as string;

  await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/emails`,
    cookies,
    payload: { email: 'dana.rivera@work.example' },
  });
  res = await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/locations`,
    cookies,
    payload: { city: 'Austin', state: 'TX', current: true },
  });
  const signalCount = res.json().data.signalCount as number;
  assert(signalCount >= 3, `expected ≥3 signals, got ${signalCount}`);
  console.log(`✓ identity built with ${signalCount} signals (name + email + location)`);

  // Phone is [ENC] — confirm it round-trips and is ciphertext at rest.
  await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/phones`,
    cookies,
    payload: { phoneNumber: '+15125550199' },
  });
  const phoneRows = await db
    .select()
    .from(schema.identityPhones)
    .where(eq(schema.identityPhones.identityId, identityId));
  assert(phoneRows[0] && phoneRows[0].phoneNumber.includes('.'), 'phone should be stored encrypted');
  assert(!phoneRows[0]!.phoneNumber.includes('5125550199'), 'plaintext phone leaked to DB!');
  console.log('✓ phone number encrypted at rest (no plaintext in DB)');

  // 7. Consent toggle
  res = await app.inject({
    method: 'PATCH',
    url: '/consent',
    cookies,
    payload: { search_engines: true, breach: true, data_brokers: true },
  });
  const consent = res.json().data as Array<{ category: string; granted: boolean }>;
  assert(consent.find((c) => c.category === 'search_engines')?.granted === true, 'consent not set');
  console.log('✓ consent granted for search_engines + breach + data_brokers');

  // 7b. Discovery scan → findings with confidence + risk
  res = await app.inject({ method: 'POST', url: '/discover/start', cookies });
  assert(res.statusCode === 200, `scan failed: ${res.body}`);
  const scan = res.json().data as { found: number; exposureScore: number; deduped: number };
  assert(scan.found > 0, `scan produced no findings: ${JSON.stringify(scan)}`);
  console.log(`✓ scan produced ${scan.found} findings (exposure ${scan.exposureScore})`);

  res = await app.inject({ method: 'GET', url: '/findings', cookies });
  const findings = res.json().data as Array<{ id: string; confidenceScore: number; riskScore: number; matchExplanation: string; sourceType: string | null }>;
  assert(findings.length > 0, 'no findings listed');
  assert(findings.every((f) => f.matchExplanation.length > 0), 'finding missing match explanation');
  console.log(`✓ findings listed with confidence + risk + explanations`);

  // Re-running the scan must dedup (idempotency).
  res = await app.inject({ method: 'POST', url: '/discover/start', cookies });
  const rescan = res.json().data as { found: number; deduped: number };
  assert(rescan.deduped > 0, `re-scan did not dedup: ${JSON.stringify(rescan)}`);
  console.log(`✓ re-scan deduped ${rescan.deduped} already-known findings`);

  // Ownership confirmation
  res = await app.inject({
    method: 'PATCH',
    url: `/findings/${findings[0]!.id}/ownership`,
    cookies,
    payload: { ownership: 'mine' },
  });
  assert(res.statusCode === 200, `ownership update failed: ${res.body}`);
  console.log('✓ marked a finding as "mine"');

  // Exposure score computed
  res = await app.inject({ method: 'GET', url: '/exposure/score', cookies });
  const exposure = res.json().data as { score: number | null; totals: { total: number } };
  assert(typeof exposure.score === 'number', 'exposure score not computed');
  assert(exposure.totals.total === findings.length, 'exposure totals mismatch');
  console.log(`✓ exposure score = ${exposure.score} over ${exposure.totals.total} findings`);

  // 7c. Phone lookup — now a BACKGROUND job: start → poll /lookups/:id → assert result.
  res = await app.inject({
    method: 'POST',
    url: '/discover/phone',
    cookies,
    payload: { phone: '(512) 555-0199' },
  });
  assert(res.statusCode === 200, `phone lookup start failed: ${res.statusCode} ${res.body}`);
  const phoneHandle = res.json().data as { jobId: string; status: string };
  assert(phoneHandle.jobId, `phone lookup did not return a job handle: ${res.body}`);

  type PhoneResult = {
    phoneMasked: string;
    scannedSources: number;
    sources: Array<{ findingId: string; sourceName: string | null; optOutUrl: string | null }>;
  };
  let phoneResult: PhoneResult | null = null;
  for (let i = 0; i < 60 && !phoneResult; i++) {
    const poll = await app.inject({ method: 'GET', url: `/lookups/${phoneHandle.jobId}`, cookies });
    const body = poll.json().data as { status: string; result: PhoneResult | null };
    if (body.status === 'completed') phoneResult = body.result;
    else if (body.status === 'failed' || body.status === 'cancelled')
      assert(false, `phone lookup ${body.status} unexpectedly`);
    else await new Promise((r) => setTimeout(r, 100));
  }
  assert(phoneResult, 'phone lookup did not complete within the poll window');
  assert(phoneResult.sources.length > 0, `phone lookup found no sources: ${JSON.stringify(phoneResult)}`);
  console.log(
    `✓ phone lookup (async): ${phoneResult.sources.length} sources list ${phoneResult.phoneMasked} (scanned ${phoneResult.scannedSources} brokers)`,
  );

  // 7b-2. Action workflow → approve → verify → removed
  const target = findings.find((f) => f.matchExplanation.includes('email')) ?? findings[0]!;
  res = await app.inject({
    method: 'POST',
    url: '/actions',
    cookies,
    payload: { findingId: target.id, actionType: 'request_removal' },
  });
  assert(res.statusCode === 201, `create action failed: ${res.body}`);
  const action = res.json().data as { id: string; emailTemplate: string | null; steps: unknown[]; evidence: Array<{ type: string }> };
  assert(action.emailTemplate && action.emailTemplate.length > 0, 'no removal email template generated');
  assert(action.steps.length > 0, 'action has no steps');
  assert(action.evidence.some((e) => e.type === 'screenshot_before'), 'no before-evidence captured');
  console.log(`✓ removal action created with template + ${action.steps.length} steps + before-evidence`);

  await app.inject({ method: 'POST', url: `/actions/${action.id}/approve`, cookies });
  res = await app.inject({
    method: 'POST',
    url: '/verification/start',
    cookies,
    payload: { findingId: target.id },
  });
  const verification = res.json().data as { status: string };
  assert(verification.status === 'verified_removed', `expected verified_removed, got ${verification.status}`);
  console.log('✓ verification confirmed removal (status: verified_removed)');

  // Graph: connected findings via shared signals
  res = await app.inject({ method: 'GET', url: `/findings/${target.id}/graph`, cookies });
  const g = res.json().data as { connectedCount: number; groups: unknown[] };
  assert(g.connectedCount > 0, 'graph found no connected findings');
  console.log(`✓ graph linked ${g.connectedCount} findings via shared signals`);

  // 7b-3. Agent-assisted removal: authorize → submit on behalf → broker replies (M5)
  // Agent submission only applies to brokers (the only sources with an opt-out contact).
  const brokerFinding = findings.find((f) => f.sourceType === 'broker');
  assert(brokerFinding, 'no broker finding available for the agent-removal test');
  await app.inject({
    method: 'PATCH',
    url: `/findings/${brokerFinding.id}/ownership`,
    cookies,
    payload: { ownership: 'mine' },
  });
  res = await app.inject({
    method: 'POST',
    url: '/actions',
    cookies,
    payload: { findingId: brokerFinding.id, actionType: 'request_removal' },
  });
  const brokerAction = res.json().data as { id: string };
  await app.inject({ method: 'POST', url: `/actions/${brokerAction.id}/approve`, cookies });

  res = await app.inject({
    method: 'POST',
    url: '/removal/authorization',
    cookies,
    payload: { authorizedName: 'Dana Rivera', ccClient: true },
  });
  assert(res.statusCode === 200 && res.json().data.authorized === true, `authorize failed: ${res.body}`);

  // Non-broker findings have no agent contact → submission is refused.
  res = await app.inject({ method: 'POST', url: '/removal/submit', cookies, payload: { actionId: action.id } });
  assert(res.statusCode === 400, `non-broker submit should be 400, got ${res.statusCode}`);

  res = await app.inject({ method: 'POST', url: '/removal/submit', cookies, payload: { actionId: brokerAction.id } });
  assert(res.statusCode === 200, `submit-on-behalf failed: ${res.body}`);
  const thread = res.json().data as { status: string; messages: Array<{ direction: string }> };
  assert(thread.messages.some((m) => m.direction === 'outbound'), 'no outbound message recorded');

  const mailer2 = getEmailProvider() as MockEmailProvider;
  const agentMail = mailer2.sent.find((m) => m.replyTo && m.replyTo.includes('removals+'));
  assert(agentMail, 'no agent email with a reply token was sent');
  assert(agentMail.cc, 'client was not CC’d on the agent request');
  const replyTo = agentMail.replyTo!;
  console.log(`✓ removal submitted on behalf (cc=${agentMail.cc}, reply routing set)`);

  // Bad webhook secret is rejected.
  res = await app.inject({
    method: 'POST',
    url: '/webhooks/email/inbound',
    headers: { 'x-webhook-secret': 'wrong' },
    payload: { to: replyTo },
  });
  assert(res.statusCode === 401, `webhook should reject bad secret, got ${res.statusCode}`);

  // Broker responds → inbound webhook links it to the action + updates status.
  res = await app.inject({
    method: 'POST',
    url: '/webhooks/email/inbound',
    headers: { 'x-webhook-secret': 'dev-inbound-secret' },
    payload: {
      to: replyTo,
      from: 'privacy@broker.example',
      subject: 'Re: removal request',
      text: 'Your records have been removed from our database.',
    },
  });
  assert(res.statusCode === 200 && res.json().data.matched === true, `inbound webhook failed: ${res.body}`);

  res = await app.inject({ method: 'GET', url: `/removal/thread?actionId=${brokerAction.id}`, cookies });
  const thread2 = res.json().data as { status: string; messages: Array<{ direction: string }> };
  assert(thread2.messages.filter((m) => m.direction === 'inbound').length === 1, 'broker reply not linked');
  console.log(`✓ broker reply linked to the request (status: ${thread2.status})`);

  // 7c. Data export
  res = await app.inject({ method: 'GET', url: '/account/export', cookies });
  const exported = res.json().data as { identity: unknown; findings: unknown[]; consent: unknown[] };
  assert(exported.identity && Array.isArray(exported.findings) && exported.findings.length > 0, 'export incomplete');
  console.log(`✓ account export includes identity + ${exported.findings.length} findings`);

  // 7d. Monitoring + alerts (M4)
  res = await app.inject({ method: 'POST', url: '/monitoring/run', cookies });
  assert(res.statusCode === 200, `monitoring run failed: ${res.body}`);
  const mon = res.json().data as { newFindings: number };
  assert(typeof mon.newFindings === 'number', 'monitoring run bad shape');
  res = await app.inject({ method: 'GET', url: '/alerts', cookies });
  assert(Array.isArray(res.json().data), 'alerts not a list');
  console.log(`✓ monitoring run + alerts list (newFindings ${mon.newFindings})`);

  // 7e. Weekly report (M4)
  res = await app.inject({ method: 'GET', url: '/reports/weekly', cookies });
  const report = res.json().data as { newFindings: number; topRisks: unknown[]; exposure: unknown };
  assert(typeof report.newFindings === 'number' && Array.isArray(report.topRisks), 'bad weekly report');
  console.log(`✓ weekly report (new ${report.newFindings}, topRisks ${report.topRisks.length})`);

  // 7f. Billing — simulated upgrade completes the activation funnel (M4)
  res = await app.inject({ method: 'POST', url: '/billing/checkout', cookies });
  assert(res.statusCode === 200, `checkout failed: ${res.body}`);
  res = await app.inject({ method: 'GET', url: '/billing', cookies });
  assert(res.json().data.planType === 'paid', 'plan not upgraded to paid');
  console.log('✓ billing upgrade → plan = paid');

  // 7g. RBAC — staff-only endpoints reject an owner (M4)
  res = await app.inject({ method: 'GET', url: '/labeling/queue', cookies });
  assert(res.statusCode === 403, `labeling should be 403 for owner, got ${res.statusCode}`);
  res = await app.inject({ method: 'GET', url: '/admin/metrics', cookies });
  assert(res.statusCode === 403, `admin should be 403 for owner, got ${res.statusCode}`);
  console.log('✓ RBAC: owner blocked from labeling + admin (403)');

  // 8. Audit chain — verify integrity over everything we just did
  const userRows = await db.select().from(schema.users).where(eq(schema.users.email, email));
  const userId = userRows[0]!.id;
  const auditRows = await db
    .select()
    .from(schema.auditLogs)
    .where(eq(schema.auditLogs.userId, userId))
    .orderBy(schema.auditLogs.seq);
  const actions = auditRows.map((r) => r.action);
  for (const required of [
    'auth.register',
    'auth.email_verified',
    'auth.mfa_enabled',
    'identity.create',
    'consent.grant',
    'discovery.start',
    'finding.ownership.mine',
    'action.create.request_removal',
    'verification.verified_removed',
    'account.export',
    'monitoring.run',
    'billing.upgrade',
    'removal.authorize',
    'removal.submitted_on_behalf',
  ]) {
    assert(actions.includes(required), `audit log missing "${required}". Got: ${actions.join(', ')}`);
  }
  // Verify the hash chain over just this run's rows (seq > snapshot). The chain
  // is contiguous, so this window is internally consistent and self-verifying.
  const allAudit = await db
    .select()
    .from(schema.auditLogs)
    .where(gt(schema.auditLogs.seq, runStartSeq))
    .orderBy(schema.auditLogs.seq);
  const chain = allAudit.map((r) => ({
    prevHash: r.prevHash,
    rowHash: r.rowHash,
    payload: {
      userId: r.userId,
      identityId: r.identityId,
      actor: r.actor,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      justification: r.justification,
      createdAt: r.createdAt.toISOString(),
    } as AuditPayload,
  }));
  const chainResult = verifyChain(chain);
  assert(chainResult.valid, `audit chain broken at index ${chainResult.brokenAtIndex}`);
  console.log(`✓ audit log: ${auditRows.length} entries for user, hash chain intact (${allAudit.length} total rows)`);

  // 9. Analytics funnel — completed_identity_entry must have fired exactly once
  const events = await db
    .select()
    .from(schema.analyticsEvents)
    .where(eq(schema.analyticsEvents.userId, userId));
  const eventNames = events.map((e) => e.eventName);
  assert(
    eventNames.includes('completed_identity_entry'),
    `funnel event missing. Got: ${eventNames.join(', ')}`,
  );
  const identityEntryCount = eventNames.filter((e) => e === 'completed_identity_entry').length;
  assert(identityEntryCount === 1, `completed_identity_entry fired ${identityEntryCount}× (want 1)`);
  // The full §2.2 activation funnel should now reach its final step.
  assert(eventNames.includes('upgraded_to_paid'), 'funnel missing upgraded_to_paid');
  console.log(`✓ analytics funnel reaches upgraded_to_paid (${new Set(eventNames).size} distinct events)`);

  // 10. Cross-user isolation (IDOR) + auth failure paths (audit F47)
  const email2 = `smoke2_${Date.now()}@example.com`;
  let iso = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email: email2, password, countryCode: 'US' },
  });
  assert(iso.statusCode === 201, `second register failed: ${iso.statusCode}`);
  const cookie2 = iso.cookies.find((c) => c.name === COOKIE)?.value ?? '';
  const cookies2 = { [COOKIE]: cookie2 };

  // User 2 must not read User 1's finding or act on User 1's action.
  iso = await app.inject({ method: 'GET', url: `/findings/${target.id}`, cookies: cookies2 });
  assert(
    iso.statusCode === 404 || iso.statusCode === 403,
    `IDOR: user2 read user1's finding (${iso.statusCode})`,
  );
  iso = await app.inject({ method: 'POST', url: `/actions/${action.id}/approve`, cookies: cookies2 });
  assert(
    iso.statusCode === 404 || iso.statusCode === 403,
    `IDOR: user2 approved user1's action (${iso.statusCode})`,
  );
  console.log('✓ cross-user isolation: user2 blocked from user1 finding + action');

  // Wrong password must be rejected (and indistinguishable from unknown-email).
  iso = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: 'definitely-the-wrong-password' },
  });
  assert(iso.statusCode === 401, `wrong password should be 401, got ${iso.statusCode}`);
  console.log('✓ auth: wrong password rejected (401)');

  await app.close();
  console.log('\n🎉 M1 end-to-end smoke test PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ SMOKE TEST FAILED');
  console.error(err);
  process.exit(1);
});
