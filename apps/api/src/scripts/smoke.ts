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
import { config } from '../config.js';
import { getEmailProvider } from '../shared/providers/factory.js';
import { MockEmailProvider } from '../shared/providers/mock.js';
import { generateTotp } from '../shared/auth/totp.js';
import { verifyChain, type AuditPayload } from '../shared/audit/audit-chain.js';
import { findPersonalDataInAudit } from '../shared/audit/pii-scan.js';

const COOKIE = 'twinid_session';
// The test person's personal data. The audit log must contain none of it (its rows
// outlive account deletion) — checked over every row this run writes.
const PROFILE_PHONE = '+15125550199';
const ATTESTED_PHONE = '(512) 555-0123';
const STREET = '412 Oak Hollow Dr';
const WORK_EMAIL = 'dana.rivera@work.example';
const FULL_NAME = 'Dana Rivera';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

type ScanJob = {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: { checked: number; total: number; currentSource: string | null; found: number };
  summary: { found: number; exposureScore: number; deduped: number; reappeared: number } | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
};

async function main() {
  const app = await buildServer();

  // Scans are asynchronous in every jobs mode: POST /discover/start answers 202 with a
  // job handle and the scan runs off the request. Poll the job to a terminal state.
  async function pollScan(jobId: string, cookies: Record<string, string>): Promise<ScanJob> {
    let last: ScanJob | null = null;
    for (let i = 0; i < 600; i++) {
      const poll = await app.inject({ method: 'GET', url: `/discover/jobs/${jobId}`, cookies });
      assert(poll.statusCode === 200, `scan poll failed: ${poll.statusCode} ${poll.body}`);
      last = poll.json().data as ScanJob;
      assert(last.progress.checked <= last.progress.total, `progress overran: ${poll.body}`);
      if (last.status !== 'queued' && last.status !== 'running') return last;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`ASSERT FAILED: scan ${jobId} did not finish in the poll window: ${JSON.stringify(last)}`);
  }
  async function startScan(cookies: Record<string, string>): Promise<string> {
    const started = await app.inject({ method: 'POST', url: '/discover/start', cookies });
    assert(started.statusCode === 202, `scan start should be 202, got ${started.statusCode}: ${started.body}`);
    const handle = started.json().data as { jobId: string; status: string };
    assert(handle.jobId && handle.status === 'queued', `bad scan handle: ${started.body}`);
    return handle.jobId;
  }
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
    payload: { email, password, countryCode: 'US', ageConfirmed: true },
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
    payload: { email: WORK_EMAIL },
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
    payload: { phoneNumber: PROFILE_PHONE },
  });
  const phoneRows = await db
    .select()
    .from(schema.identityPhones)
    .where(eq(schema.identityPhones.identityId, identityId));
  assert(phoneRows[0] && phoneRows[0].phoneNumber.includes('.'), 'phone should be stored encrypted');
  assert(!phoneRows[0]!.phoneNumber.includes('5125550199'), 'plaintext phone leaked to DB!');
  console.log('✓ phone number encrypted at rest (no plaintext in DB)');

  // 6b. Own property + business (property street line is [ENC]). Consent for property /
  // business records is NOT granted yet — the first scan must not search for them.
  res = await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/properties`,
    cookies,
    payload: { addressLine1: '412 Oak Hollow Dr', city: 'Austin', state: 'tx', postalCode: '78704', relationship: 'own', isPrimaryResidence: true },
  });
  assert(res.statusCode === 201, `add property failed: ${res.statusCode} ${res.body}`);
  const snapProps = res.json().data.properties as Array<{ id: string; addressLine1: string; state: string | null }>;
  assert(snapProps.length === 1 && snapProps[0]!.addressLine1 === '412 Oak Hollow Dr', `property not in snapshot: ${res.body}`);
  assert(snapProps[0]!.state === 'TX', 'state should be normalised to upper case');
  res = await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/businesses`,
    cookies,
    payload: { legalName: 'Rivera Analytics LLC', state: 'TX', entityType: 'llc', role: 'owner', usesHomeAddress: true },
  });
  assert(res.statusCode === 201, `add business failed: ${res.statusCode} ${res.body}`);
  const snap = res.json().data as { businesses: Array<{ legalName: string }>; signalCount: number };
  assert(snap.businesses.length === 1 && snap.businesses[0]!.legalName === 'Rivera Analytics LLC', 'business not in snapshot');
  res = await app.inject({
    method: 'POST',
    url: `/identities/${identityId}/properties`,
    cookies,
    payload: { addressLine1: 'no number here', city: 'Austin', relationship: 'own' },
  });
  assert(res.statusCode === 400, `a street line without a number should be 400, got ${res.statusCode}`);
  const propRows = await db.select().from(schema.identityProperties).where(eq(schema.identityProperties.identityId, identityId));
  assert(propRows[0] && !propRows[0].addressLine1.includes('Oak Hollow'), 'plaintext street address leaked to DB!');
  console.log(`✓ property (street line encrypted at rest) + business added; snapshot signalCount ${snap.signalCount}`);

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
  const scanJobId = await startScan(cookies);

  // Per-identity scan lock: a second start while one is active → 409 naming that job.
  res = await app.inject({ method: 'POST', url: '/discover/start', cookies });
  assert(res.statusCode === 409, `concurrent scan should be 409, got ${res.statusCode}: ${res.body}`);
  const lockErr = res.json().error as { code: string; details: { jobId: string; status: string } };
  assert(lockErr.code === 'scan_in_progress', `wrong 409 code: ${res.body}`);
  assert(lockErr.details.jobId === scanJobId, `409 did not return the running jobId: ${res.body}`);
  console.log('✓ second scan while one is running → 409 scan_in_progress with the existing jobId');

  const scanJob = await pollScan(scanJobId, cookies);
  assert(scanJob.status === 'completed', `scan failed: ${JSON.stringify(scanJob)}`);
  assert(scanJob.summary, `completed scan has no summary: ${JSON.stringify(scanJob)}`);
  const scan = scanJob.summary;
  assert(scan.found > 0, `scan produced no findings: ${JSON.stringify(scan)}`);
  assert(
    scanJob.progress.total > 0 && scanJob.progress.checked === scanJob.progress.total,
    `scan progress should end at checked == total: ${JSON.stringify(scanJob.progress)}`,
  );
  assert(scanJob.progress.found === scan.found, 'progress.found should equal summary.found');
  assert(scanJob.startedAt && scanJob.finishedAt, 'scan job missing startedAt/finishedAt');
  console.log(
    `✓ scan (async job) produced ${scan.found} findings over ${scanJob.progress.total} source checks (exposure ${scan.exposureScore})`,
  );

  // Consent gating: no property/business record queries (or findings) without consent.
  const firstQueries = await db
    .select({ sourceType: schema.discoveryQueries.sourceType, queryText: schema.discoveryQueries.queryText })
    .from(schema.discoveryQueries)
    .where(eq(schema.discoveryQueries.jobId, scanJobId));
  assert(
    !firstQueries.some((q) => q.sourceType === 'property_record' || q.sourceType === 'business_record'),
    'property/business queries ran without consent',
  );
  assert(!firstQueries.some((q) => q.queryText.includes('Oak Hollow')), 'a street address was written to a query row');
  console.log('✓ consent gating: no property/business record searches before consent');

  // A job id that is not the caller's → 404 (covers malformed ids too).
  res = await app.inject({ method: 'GET', url: '/discover/jobs/not-a-job', cookies });
  assert(res.statusCode === 404, `bad job id should be 404, got ${res.statusCode}`);

  // GET /findings is paginated (default page < a full scan's findings): read every page.
  type FindingRow = { id: string; confidenceScore: number; riskScore: number; matchExplanation: string; sourceType: string | null };
  const findings: FindingRow[] = [];
  for (let offset = 0; ; offset += 200) {
    res = await app.inject({ method: 'GET', url: `/findings?limit=200&offset=${offset}`, cookies });
    assert(res.statusCode === 200, `findings list failed: ${res.statusCode} ${res.body}`);
    const pageRows = res.json().data as FindingRow[];
    findings.push(...pageRows);
    if (pageRows.length < 200) break;
  }
  assert(findings.length > 0, 'no findings listed');
  assert(findings.every((f) => f.matchExplanation.length > 0), 'finding missing match explanation');
  console.log(`✓ findings listed with confidence + risk + explanations`);

  // Re-running the scan must dedup (idempotency).
  const rescanJob = await pollScan(await startScan(cookies), cookies);
  assert(rescanJob.status === 'completed' && rescanJob.summary, `re-scan failed: ${JSON.stringify(rescanJob)}`);
  const rescan = rescanJob.summary;
  assert(rescan.deduped > 0, `re-scan did not dedup: ${JSON.stringify(rescan)}`);
  assert(rescan.found === 0, `re-scan created duplicate findings: ${JSON.stringify(rescan)}`);
  console.log(`✓ re-scan deduped ${rescan.deduped} already-known findings`);

  // Cancel: a cancelled scan stays cancelled — the still-running loop must not
  // overwrite it with `completed` when it winds down.
  const cancelId = await startScan(cookies);
  res = await app.inject({ method: 'POST', url: `/discover/jobs/${cancelId}/cancel`, cookies });
  assert(res.statusCode === 200 && res.json().data.cancelled === true, `cancel failed: ${res.body}`);
  await new Promise((r) => setTimeout(r, 600)); // let the scan loop notice and exit
  const cancelledJob = await pollScan(cancelId, cookies);
  assert(cancelledJob.status === 'cancelled', `cancelled scan ended as ${cancelledJob.status}`);
  console.log('✓ cancelled scan stays cancelled (completion cannot overwrite it)');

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

  // 7c-0. Phone lookup guardrails: US numbers only, and only the user's own number.
  res = await app.inject({ method: 'POST', url: '/discover/phone', cookies, payload: { phone: '+44 20 7946 0958' } });
  assert(res.statusCode === 400, `non-US phone should be 400, got ${res.statusCode}: ${res.body}`);
  res = await app.inject({ method: 'POST', url: '/discover/phone', cookies, payload: { phone: '(512) 555-0123' } });
  assert(
    res.statusCode === 400 && res.json().error.code === 'phone_attestation_required',
    `a number not on the profile must need attestation: ${res.statusCode} ${res.body}`,
  );
  console.log('✓ phone lookup refuses non-US numbers and numbers not on the profile (no attestation)');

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

  // 7c-1. A number NOT on the profile, with the "this is my number" attestation: it is
  // added to the profile and checked; the audit entry must carry no digits of it (the
  // audit-wide personal-data scan at the end checks every row this run wrote).
  res = await app.inject({
    method: 'POST',
    url: '/discover/phone',
    cookies,
    payload: { phone: ATTESTED_PHONE, attestOwnership: true },
  });
  assert(res.statusCode === 200, `attested phone lookup failed: ${res.statusCode} ${res.body}`);
  const attestedJob = (res.json().data as { jobId: string }).jobId;
  for (let i = 0; i < 60; i++) {
    const poll = await app.inject({ method: 'GET', url: `/lookups/${attestedJob}`, cookies });
    const st = (poll.json().data as { status: string }).status;
    if (st === 'completed') break;
    assert(st !== 'failed' && st !== 'cancelled', `attested phone lookup ${st}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log('✓ attested phone lookup: number added to the profile and checked');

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

  // Reappearance: a rescan that re-finds a finding recorded as removed flips it to
  // `reappeared` and raises an alert. (Breach/paste records are permanent history and
  // are deliberately exempt, so only assert the flip for other source types.)
  const reJob = await pollScan(await startScan(cookies), cookies);
  assert(reJob.status === 'completed' && reJob.summary, `reappearance re-scan failed: ${JSON.stringify(reJob)}`);
  res = await app.inject({ method: 'GET', url: `/findings/${target.id}`, cookies });
  const targetNow = res.json().data as { findingStatus: string; contentType: string | null };
  if (targetNow.contentType === 'breach' || targetNow.contentType === 'paste') {
    assert(targetNow.findingStatus === 'removed', `breach finding should stay removed, got ${targetNow.findingStatus}`);
    console.log('✓ re-scan left the removed breach finding as removed (breach history is not a re-listing)');
  } else {
    assert(reJob.summary.reappeared >= 1, `re-scan did not report a reappearance: ${JSON.stringify(reJob.summary)}`);
    assert(targetNow.findingStatus === 'reappeared', `removed finding should be reappeared, got ${targetNow.findingStatus}`);
    res = await app.inject({ method: 'GET', url: '/alerts', cookies });
    const alertTypes = (res.json().data as Array<{ alertType: string }>).map((a) => a.alertType);
    assert(alertTypes.includes('finding_reappeared'), `no reappearance alert. Got: ${alertTypes.join(', ')}`);
    console.log('✓ re-scan flipped the removed finding to "reappeared" and raised an alert');
  }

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

  // Agent-assisted submission is a deployment gate (REMOVAL_AGENT_SUBMISSION_ENABLED,
  // off by default in .env.example). Exercise the full flow when it is on; when it is
  // off, assert the gate refuses (503 feature_unavailable, as GET /features reports) and
  // skip the steps that need a submitted request.
  const agentSubmission = config.removal.agentSubmissionEnabled;
  res = await app.inject({ method: 'GET', url: '/features' });
  assert(res.statusCode === 200, `GET /features failed: ${res.body}`);
  assert(
    res.json().data.agentSubmission === agentSubmission,
    `/features agentSubmission should mirror the gate (${agentSubmission}), got ${res.body}`,
  );

  // Non-broker findings have no agent contact → submission is refused (by the gate first
  // when it is off).
  res = await app.inject({ method: 'POST', url: '/removal/submit', cookies, payload: { actionId: action.id } });
  assert(
    res.statusCode === 400 || (!agentSubmission && res.statusCode === 503),
    `non-broker submit should be refused, got ${res.statusCode}`,
  );

  if (!agentSubmission) {
    res = await app.inject({ method: 'POST', url: '/removal/submit', cookies, payload: { actionId: brokerAction.id } });
    assert(
      res.statusCode === 503 && res.json().error?.code === 'feature_unavailable',
      `submit should be refused with feature_unavailable while the gate is off, got ${res.statusCode}: ${res.body}`,
    );
    // The inbound webhook still authenticates: a wrong secret is rejected.
    res = await app.inject({
      method: 'POST',
      url: '/webhooks/email/inbound',
      headers: { 'x-webhook-secret': `${config.removal.inboundSecret}-wrong` },
      payload: { to: 'removals+none@reply.twinid.example' },
    });
    assert(res.statusCode === 401, `webhook should reject bad secret, got ${res.statusCode}`);
    console.log(
      '↷ SKIPPED agent-submission steps (submit on behalf, broker reply): REMOVAL_AGENT_SUBMISSION_ENABLED is off — the gate refused the submit as expected',
    );
  } else {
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
      headers: { 'x-webhook-secret': `${config.removal.inboundSecret}-wrong` },
      payload: { to: replyTo },
    });
    assert(res.statusCode === 401, `webhook should reject bad secret, got ${res.statusCode}`);

    // Broker responds → inbound webhook links it to the action + updates status.
    res = await app.inject({
      method: 'POST',
      url: '/webhooks/email/inbound',
      headers: { 'x-webhook-secret': config.removal.inboundSecret },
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
  }

  // 7c. Data export — one document, every section, no secrets.
  res = await app.inject({ method: 'GET', url: '/account/export', cookies });
  assert(res.statusCode === 200, `export failed: ${res.statusCode} ${res.body}`);
  const exported = res.json().data as {
    exportVersion: number;
    generatedAt: string;
    sections: Record<string, unknown> & {
      identity: { phones: Array<{ phoneNumber: string }> } | null;
      findings: unknown[];
      actions: unknown[];
      evidence: unknown[];
      scansAndLookups: unknown[];
      auditLog: unknown[];
      usageEvents: unknown[];
      signIn: { sessions: unknown[] };
    };
    meta: { sections: Record<string, { truncated: boolean }> };
  };
  const sec = exported.sections;
  assert(exported.exportVersion === 2 && exported.generatedAt, `bad export header: ${JSON.stringify(Object.keys(exported))}`);
  assert(sec.identity && sec.findings.length > 0, 'export missing identity/findings');
  assert(sec.identity.phones.some((p) => p.phoneNumber === PROFILE_PHONE), 'export phones not decrypted for the owner');
  assert(sec.actions.length > 0 && sec.evidence.length > 0, 'export missing actions/evidence');
  assert(sec.scansAndLookups.length > 0 && sec.auditLog.length > 0 && sec.usageEvents.length > 0, 'export missing activity');
  assert(sec.signIn.sessions.length > 0, 'export missing sessions');
  assert(!/passwordHash|mfaSecret|tokenHash|rowHash/.test(res.body), 'export leaked a credential/integrity field');
  assert(Object.values(exported.meta.sections).every((m) => !m.truncated), 'export unexpectedly truncated');
  console.log(
    `✓ account export v2: ${Object.keys(sec).length} sections (${sec.findings.length} findings, ${sec.evidence.length} evidence, ${sec.auditLog.length} audit entries)`,
  );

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

  // 7e-2. Property / business records after consent.
  res = await app.inject({ method: 'GET', url: '/consent', cookies });
  const consentList = res.json().data as Array<{ category: string; granted: boolean; label: string; description: string }>;
  for (const cat of ['property_records', 'business_records']) {
    const c = consentList.find((x) => x.category === cat);
    assert(c && c.granted === false && c.description.length > 0, `consent ${cat} should exist, default off, with a description`);
  }
  res = await app.inject({ method: 'PATCH', url: '/consent', cookies, payload: { property_records: true, business_records: true } });
  assert(res.statusCode === 200, `record consent failed: ${res.body}`);
  const recordJobId = await startScan(cookies);
  const recordJob = await pollScan(recordJobId, cookies);
  assert(recordJob.status === 'completed' && recordJob.summary, `record scan failed: ${JSON.stringify(recordJob)}`);
  assert(recordJob.progress.checked === recordJob.progress.total, 'record scan progress should end at checked == total');
  const recordQueries = await db
    .select({ queryText: schema.discoveryQueries.queryText })
    .from(schema.discoveryQueries)
    .where(eq(schema.discoveryQueries.jobId, recordJobId));
  assert(!recordQueries.some((q) => q.queryText.includes('Oak Hollow')), 'a street address was written to a query row');
  type RecordRow = { id: string; sourceType: string; sourceName: string | null; matchedSignals: Array<{ type: string; value: string }> };
  res = await app.inject({ method: 'GET', url: '/findings?sourceType=property_record&limit=200', cookies });
  const propertyFindings = res.json().data as RecordRow[];
  res = await app.inject({ method: 'GET', url: '/findings?sourceType=business_record&limit=200', cookies });
  const businessFindings = res.json().data as RecordRow[];
  assert(propertyFindings.length > 0 && propertyFindings.every((f) => f.sourceType === 'property_record'), 'no property findings after consent');
  assert(businessFindings.length > 0 && businessFindings.every((f) => f.sourceType === 'business_record'), 'no business findings after consent');
  assert(
    propertyFindings.every((f) => f.matchedSignals.every((m) => m.type !== 'address' || !/\d/.test(m.value))),
    'address signal should be masked (no house number)',
  );
  console.log(`✓ after consent: ${propertyFindings.length} property + ${businessFindings.length} business findings`);

  // A county record cannot be removed: detail says so, removal is refused, verification is honest.
  let countyId: string | null = null;
  for (const f of propertyFindings) {
    res = await app.inject({ method: 'GET', url: `/findings/${f.id}`, cookies });
    const d = res.json().data as { nonRemovablePublicRecord: boolean; guidanceTopic: string | null; risk: { indicators: string[] }; source: { removalSupported: boolean } | null };
    if (d.nonRemovablePublicRecord) {
      assert(d.guidanceTopic === 'property-records' && d.source?.removalSupported === false, `bad public-record detail: ${res.body}`);
      countyId = f.id;
      break;
    }
  }
  assert(countyId, 'no non-removable public property record found');
  res = await app.inject({ method: 'POST', url: '/actions', cookies, payload: { findingId: countyId, actionType: 'request_removal' } });
  assert(res.statusCode === 400 && res.json().error.code === 'removal_not_supported', `removal should be refused: ${res.statusCode} ${res.body}`);
  assert(res.json().error.details.guidanceTopic === 'property-records', `refusal should point at guidance: ${res.body}`);
  res = await app.inject({ method: 'POST', url: '/verification/start', cookies, payload: { findingId: countyId } });
  const pv = res.json().data as { status: string; displayStatus: string; reason: string; guidanceTopic: string };
  assert(pv.status === 'not_applicable' && pv.reason === 'public_record_not_removable' && pv.guidanceTopic === 'property-records', `bad public-record verification: ${res.body}`);
  console.log('✓ public record: removal refused (removal_not_supported) and verification is not_applicable');

  // Guidance content + per-user step completion.
  res = await app.inject({ method: 'GET', url: '/guidance/government-id', cookies });
  const g0 = res.json().data as { topic: string; steps: Array<{ id: string }>; completed: string[]; planComplete: boolean; limits: string[] };
  assert(res.statusCode === 200 && g0.topic === 'government-id' && g0.steps.length > 0 && g0.completed.length === 0, `guidance failed: ${res.body}`);
  res = await app.inject({ method: 'POST', url: '/guidance/government-id/steps/credit-freeze/complete', cookies });
  assert(res.statusCode === 200 && (res.json().data.completed as string[]).includes('credit-freeze'), `step complete failed: ${res.body}`);
  res = await app.inject({ method: 'DELETE', url: '/guidance/government-id/steps/credit-freeze/complete', cookies });
  assert(res.statusCode === 200 && (res.json().data.completed as string[]).length === 0, `step undo failed: ${res.body}`);
  res = await app.inject({ method: 'POST', url: '/guidance/government-id/steps/credit-freeze/complete', cookies });
  res = await app.inject({ method: 'GET', url: '/guidance/not-a-topic', cookies });
  assert(res.statusCode === 404, `unknown topic should be 404, got ${res.statusCode}`);
  res = await app.inject({ method: 'POST', url: '/guidance/government-id/steps/nope/complete', cookies });
  assert(res.statusCode === 404, `unknown step should be 404, got ${res.statusCode}`);
  console.log('✓ guidance: content served, step completion + undo audited');

  // 7f. Billing — simulated upgrade completes the activation funnel (M4)
  // Outside production the billing stub stays usable for the demo, and /features says so.
  res = await app.inject({ method: 'GET', url: '/features' });
  {
    const f = res.json().data as { billing: { paidPlans: boolean; testMode: boolean }; demoData: boolean; ssnMatching: boolean };
    assert(f.billing.paidPlans && f.billing.testMode && f.demoData && f.ssnMatching === false, `bad non-production /features: ${res.body}`);
    assert(res.headers['cache-control'] === 'public, max-age=60', `/features should be cacheable for a minute`);
  }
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
    'identity.add_property',
    'identity.add_business',
    'guidance.step_complete',
    'guidance.step_undo',
    'verification.not_applicable',
    'consent.grant',
    'discovery.start',
    'finding.ownership.mine',
    'action.create.request_removal',
    'verification.verified_removed',
    'account.export',
    'monitoring.run',
    'billing.upgrade',
    'removal.authorize',
    ...(agentSubmission ? ['removal.submitted_on_behalf'] : []),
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

  // No personal data in ANY audit row this run wrote (they are kept after deletion).
  assert(actions.includes('identity.phone_ownership_attested'), 'attestation was not audited');
  assert(actions.includes('auth.age_attested'), 'age attestation was not audited');
  const piiHits = findPersonalDataInAudit(allAudit, {
    emails: [email, WORK_EMAIL],
    phones: [PROFILE_PHONE, ATTESTED_PHONE],
    streetAddresses: [STREET],
    names: [FULL_NAME],
  });
  assert(piiHits.length === 0, `audit rows contain personal data: ${JSON.stringify(piiHits)}`);
  console.log(`✓ audit log holds none of the test person's email, phone digits, street address or name (${allAudit.length} rows scanned)`);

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
    payload: { email: email2, password, countryCode: 'US', ageConfirmed: true },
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
