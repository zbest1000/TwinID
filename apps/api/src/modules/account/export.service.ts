import { and, asc, eq, inArray, ne, or } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { decryptField } from '../../shared/crypto/field-encryption.js';
import {
  contentTypeForKey,
  getStorageService,
  isStoredObjectKey,
} from '../../shared/storage/storage.service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import { getMyIdentity } from '../identity/identity.service.js';
import { getConsent } from '../consent/consent.service.js';
import { explainEntities } from '../discovery/finding-detail.js';

/**
 * Right-to-know / access export (GET /account/export). One JSON document:
 *
 *   { exportVersion, format, generatedAt, account: { id, email },
 *     sections: { <name>: <data>, … },
 *     meta: { sections: { <name>: { count, truncated } }, rowCap, notes } }
 *
 * `sections` is a map so new data can be added without changing the shape. It holds
 * everything TwinID stores about the account that is the user's personal data or their
 * activity. What is deliberately left out (and why) is listed in `meta.notes`:
 * credential secrets (password hash, MFA secret, session/reset/verification token
 * hashes, passkey public keys), internal integrity fields (audit hash chain), internal
 * staff labels on findings, and the bytes of stored files — each file is listed with
 * its metadata and an authenticated download path instead of being inlined.
 *
 * Size: every list is read in pages of PAGE rows; each section is capped at ROW_CAP
 * rows (far above any real account) and `meta.sections[name].truncated` says if a cap
 * was hit, so a truncated export is never silently presented as complete.
 */

export const EXPORT_VERSION = 2;
export const EXPORT_FORMAT = 'twinid.account-export';
const PAGE = 1000;
export const ROW_CAP = 50_000;

type SectionMeta = { count: number; truncated: boolean };

async function pageAll<T>(fetch: (limit: number, offset: number) => Promise<T[]>): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await fetch(Math.min(PAGE, ROW_CAP + 1 - rows.length), offset);
    rows.push(...page);
    if (rows.length > ROW_CAP) return { rows: rows.slice(0, ROW_CAP), truncated: true };
    if (page.length < PAGE) return { rows, truncated: false };
  }
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Download paths for stored files (both routes are authenticated, owner-only). */
export const evidenceDownloadPath = (id: string) => `/evidence/${id}/file`;
export const documentDownloadPath = (id: string) => `/identities/documents/${id}/file`;

async function fileInfo(key: string | null, downloadPath: string) {
  if (!isStoredObjectKey(key)) return null;
  const stat = await getStorageService()
    .stat(key)
    .catch(() => undefined);
  return {
    contentType: contentTypeForKey(key),
    sizeBytes: stat?.size ?? null,
    // false when the object is missing; undefined-size when storage could not be asked.
    available: stat === undefined ? null : stat !== null,
    downloadPath,
  };
}

export async function buildExport(userId: string) {
  const meta: Record<string, SectionMeta> = {};
  const note = (name: string, count: number, truncated = false) => {
    meta[name] = { count, truncated };
  };

  // ── Account, profile, billing, sign-in ───────────────────────────────────
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!u) throw new Error('account not found');
  const [profile] = await db.select().from(schema.userProfiles).where(eq(schema.userProfiles.userId, userId)).limit(1);

  const account = {
    id: u.id,
    email: u.email,
    role: u.role,
    accountStatus: u.accountStatus,
    emailVerifiedAt: u.emailVerifiedAt,
    mfaEnabled: u.mfaEnabled,
    ageConfirmedAt: u.ageConfirmedAt,
    deletionScheduledAt: u.deletionScheduledAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
  const profileOut = profile
    ? {
        displayName: profile.displayName,
        timezone: profile.timezone,
        onboardingStatus: profile.onboardingStatus,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
      }
    : null;
  const billing = profile
    ? {
        planType: profile.planType,
        conciergePurchased: profile.conciergePurchased,
        // The payment provider's customer reference is internal; say only whether one exists.
        paymentCustomerOnFile: profile.stripeCustomerId !== null,
      }
    : null;

  const sessions = await pageAll((limit, offset) =>
    db
      .select({
        createdAt: schema.authSessions.createdAt,
        expiresAt: schema.authSessions.expiresAt,
        revokedAt: schema.authSessions.revokedAt,
        ipAddress: schema.authSessions.ipAddress,
        userAgent: schema.authSessions.userAgent,
      })
      .from(schema.authSessions)
      .where(eq(schema.authSessions.userId, userId))
      .orderBy(asc(schema.authSessions.createdAt))
      .limit(limit)
      .offset(offset),
  );
  note('sessions', sessions.rows.length, sessions.truncated);

  const passkeys = await db
    .select({
      createdAt: schema.webauthnCredentials.createdAt,
      deviceType: schema.webauthnCredentials.deviceType,
      backedUp: schema.webauthnCredentials.backedUp,
      transports: schema.webauthnCredentials.transports,
    })
    .from(schema.webauthnCredentials)
    .where(eq(schema.webauthnCredentials.userId, userId));
  note('passkeys', passkeys.length);

  const tokenMeta = (t: typeof schema.passwordResetTokens | typeof schema.emailVerificationTokens) =>
    db
      .select({ createdAt: t.createdAt, expiresAt: t.expiresAt, consumedAt: t.consumedAt })
      .from(t)
      .where(eq(t.userId, userId))
      .orderBy(asc(t.createdAt));
  const [passwordResets, emailVerifications] = await Promise.all([
    tokenMeta(schema.passwordResetTokens),
    tokenMeta(schema.emailVerificationTokens),
  ]);

  // ── Identity (decrypted for the owner, as in the app) + résumé documents ──
  const identitySnap = await getMyIdentity(userId);
  const identityId = identitySnap?.identity?.id ?? null;
  note('identity', identitySnap ? identitySnap.signalCount : 0);

  const docRows = identityId
    ? await db.select().from(schema.identityDocuments).where(eq(schema.identityDocuments.identityId, identityId))
    : [];
  const documents = await Promise.all(
    docRows.map(async (d) => ({
      id: d.id,
      documentType: d.documentType,
      extractionStatus: d.extractionStatus,
      parsedText: d.parsedText ? decryptField(d.parsedText) : null,
      createdAt: d.createdAt,
      file: await fileInfo(d.fileUrl, documentDownloadPath(d.id)),
    })),
  );
  note('documents', documents.length);

  // ── Consent (current state; every change is in auditLog as consent.grant/revoke) ──
  const consent = await getConsent(userId);
  note('consent', consent.length);

  // Identity-scoped sections are empty when there is no identity profile yet.
  const byIdentity = identityId !== null;
  const empty = { rows: [] as never[], truncated: false };

  // ── Findings with entities, risk components and explanations ─────────────
  const findingRows = byIdentity
    ? await pageAll((limit, offset) =>
        db
          .select({
            f: schema.findings,
            sourceName: schema.sourceRegistry.sourceName,
            sourceType: schema.sourceRegistry.sourceType,
            risk: schema.riskScores,
          })
          .from(schema.findings)
          .leftJoin(schema.sourceRegistry, eq(schema.findings.sourceId, schema.sourceRegistry.id))
          .leftJoin(schema.riskScores, eq(schema.riskScores.findingId, schema.findings.id))
          .where(eq(schema.findings.identityId, identityId!))
          .orderBy(asc(schema.findings.discoveredAt), asc(schema.findings.id))
          .limit(limit)
          .offset(offset),
      )
    : empty;
  const findingIds = findingRows.rows.map((r) => r.f.id);
  const entityRows: Array<typeof schema.findingEntities.$inferSelect> = [];
  for (let i = 0; i < findingIds.length; i += PAGE) {
    entityRows.push(
      ...(await db
        .select()
        .from(schema.findingEntities)
        .where(inArray(schema.findingEntities.findingId, findingIds.slice(i, i + PAGE)))),
    );
  }
  const entitiesBy = new Map<string, typeof entityRows>();
  for (const e of entityRows) entitiesBy.set(e.findingId, [...(entitiesBy.get(e.findingId) ?? []), e]);
  const findings = findingRows.rows.map(({ f, sourceName, sourceType, risk }) => {
    const ents = entitiesBy.get(f.id) ?? [];
    return {
      id: f.id,
      sourceUrl: f.sourceUrl,
      title: f.title,
      snippet: f.snippet,
      contentType: f.contentType ?? sourceType,
      sourceName,
      confidenceScore: f.confidenceScore,
      riskScore: f.riskScore,
      ownershipStatus: f.ownershipStatus,
      findingStatus: f.findingStatus,
      discoveredAt: f.discoveredAt,
      lastCheckedAt: f.lastCheckedAt,
      matchExplanation: explainEntities(ents),
      matchedDetails: ents.map((e) => ({ type: e.entityType, value: e.entityValue, confidence: e.confidence })),
      risk: risk
        ? {
            privacy: risk.privacyRisk,
            security: risk.securityRisk,
            reputation: risk.reputationRisk,
            employment: risk.employmentRisk,
            family: risk.familyRisk,
            executive: risk.executiveRisk,
            overall: risk.overallRisk,
            explanation: risk.explanation,
          }
        : null,
    };
  });
  note('findings', findings.length, findingRows.truncated);

  const suppressionRules = byIdentity
    ? (
        await db.select().from(schema.suppressionRules).where(eq(schema.suppressionRules.identityId, identityId!))
      ).map((r) => ({
        signalType: r.signalType,
        signalValue: r.signalValue,
        notMineCount: r.notMineCount,
        active: r.active,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }))
    : [];
  note('suppressionRules', suppressionRules.length);

  // Connections between findings derived from shared details.
  const [graphNodes, graphEdges] = byIdentity
    ? await Promise.all([
        db
          .select({ id: schema.graphNodes.id, nodeType: schema.graphNodes.nodeType, refId: schema.graphNodes.nodeRefId, label: schema.graphNodes.label, createdAt: schema.graphNodes.createdAt })
          .from(schema.graphNodes)
          .where(eq(schema.graphNodes.identityId, identityId!)),
        db
          .select({ from: schema.graphEdges.fromNodeId, to: schema.graphEdges.toNodeId, edgeType: schema.graphEdges.edgeType, weight: schema.graphEdges.weight })
          .from(schema.graphEdges)
          .where(eq(schema.graphEdges.identityId, identityId!)),
      ])
    : [[], []];
  note('connections', graphNodes.length + graphEdges.length);

  // ── Actions + steps, evidence, verifications ─────────────────────────────
  const actionRows = byIdentity
    ? await db
        .select({ a: schema.actions })
        .from(schema.actions)
        .innerJoin(schema.findings, eq(schema.actions.findingId, schema.findings.id))
        .where(eq(schema.findings.identityId, identityId!))
        .orderBy(asc(schema.actions.createdAt))
    : [];
  const actionIds = actionRows.map((r) => r.a.id);
  const stepRows = actionIds.length
    ? await db.select().from(schema.actionSteps).where(inArray(schema.actionSteps.actionId, actionIds)).orderBy(asc(schema.actionSteps.stepOrder))
    : [];
  const actions = actionRows.map(({ a }) => ({
    id: a.id,
    findingId: a.findingId,
    actionType: a.actionType,
    actionStatus: a.actionStatus,
    userApproved: a.userApproved,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    steps: stepRows
      .filter((s) => s.actionId === a.id)
      .map((s) => ({ order: s.stepOrder, title: s.title, instructions: s.instructions, status: s.status, completedAt: s.completedAt })),
  }));
  note('actions', actions.length);

  const evidenceRows = byIdentity
    ? await db
        .select({ e: schema.evidence })
        .from(schema.evidence)
        .innerJoin(schema.findings, eq(schema.evidence.findingId, schema.findings.id))
        .where(eq(schema.findings.identityId, identityId!))
        .orderBy(asc(schema.evidence.capturedAt))
    : [];
  const evidence = await Promise.all(
    evidenceRows.map(async ({ e }) => {
      const stored = isStoredObjectKey(e.storageUrl);
      return {
        id: e.id,
        findingId: e.findingId,
        actionId: e.actionId,
        type: e.evidenceType,
        sha256: e.hash,
        capturedAt: e.capturedAt,
        createdAt: e.createdAt,
        description: e.description,
        // A stored file → metadata + download path. Otherwise what the record is:
        // 'inline' (the text is in description), 'user-note', 'not-captured', or the
        // link you gave.
        file: stored ? await fileInfo(e.storageUrl, evidenceDownloadPath(e.id)) : null,
        reference: stored ? null : e.storageUrl,
      };
    }),
  );
  note('evidence', evidence.length);

  const verifications = byIdentity
    ? (
        await db
          .select({ v: schema.verifications })
          .from(schema.verifications)
          .innerJoin(schema.findings, eq(schema.verifications.findingId, schema.findings.id))
          .where(eq(schema.findings.identityId, identityId!))
          .orderBy(asc(schema.verifications.checkedAt))
      ).map(({ v }) => ({
        findingId: v.findingId,
        status: v.status,
        httpStatus: v.httpStatus,
        identifyingTextPresent: v.identifyingTextPresent,
        searchSnippetPresent: v.searchSnippetPresent,
        checkedAt: v.checkedAt,
      }))
    : [];
  note('verifications', verifications.length);

  // ── Removal authorizations + correspondence (sent requests, broker replies) ──
  const removalAuthorizations = (
    await db.select().from(schema.removalAuthorizations).where(eq(schema.removalAuthorizations.userId, userId)).orderBy(asc(schema.removalAuthorizations.authorizedAt))
  ).map((r) => ({ authorizedName: r.authorizedName, ccClient: r.ccClient, authorizedAt: r.authorizedAt, revokedAt: r.revokedAt }));
  note('removalAuthorizations', removalAuthorizations.length);

  const removalMessages = actionIds.length
    ? (
        await db.select().from(schema.removalMessages).where(inArray(schema.removalMessages.actionId, actionIds)).orderBy(asc(schema.removalMessages.receivedAt))
      ).map((m) => ({
        actionId: m.actionId,
        direction: m.direction,
        from: m.fromAddr,
        to: m.toAddr,
        cc: m.ccAddr,
        subject: m.subject,
        body: m.body,
        at: m.receivedAt,
      }))
    : [];
  note('removalMessages', removalMessages.length);

  // ── Monitoring, alerts, guidance, exposure history ───────────────────────
  const [rule] = byIdentity
    ? await db.select().from(schema.monitoringRules).where(eq(schema.monitoringRules.identityId, identityId!)).limit(1)
    : [];
  const monitoring = rule
    ? {
        ruleType: rule.ruleType,
        frequency: rule.frequency,
        enabled: rule.enabled,
        lastRunAt: rule.lastRunAt,
        nextRunAt: rule.nextRunAt,
        lastWeeklySummarySentAt: rule.lastDigestSentAt,
        createdAt: rule.createdAt,
      }
    : null;

  const alerts = byIdentity
    ? (
        await db.select().from(schema.alerts).where(eq(schema.alerts.identityId, identityId!)).orderBy(asc(schema.alerts.createdAt))
      ).map((a) => ({ alertType: a.alertType, severity: a.severity, title: a.title, message: a.message, readAt: a.readAt, createdAt: a.createdAt }))
    : [];
  note('alerts', alerts.length);

  const guidance = byIdentity
    ? (
        await db.select().from(schema.guidanceStepCompletions).where(eq(schema.guidanceStepCompletions.identityId, identityId!)).orderBy(asc(schema.guidanceStepCompletions.completedAt))
      ).map((g) => ({ topic: g.topic, stepId: g.stepId, completedAt: g.completedAt }))
    : [];
  note('guidanceProgress', guidance.length);

  const exposure = byIdentity
    ? await pageAll((limit, offset) =>
        db
          .select({
            score: schema.exposureScores.score,
            privacy: schema.exposureScores.privacyComponent,
            security: schema.exposureScores.securityComponent,
            reputation: schema.exposureScores.reputationComponent,
            computedAt: schema.exposureScores.computedAt,
          })
          .from(schema.exposureScores)
          .where(eq(schema.exposureScores.identityId, identityId!))
          .orderBy(asc(schema.exposureScores.computedAt))
          .limit(limit)
          .offset(offset),
      )
    : empty;
  note('exposureHistory', exposure.rows.length, exposure.truncated);

  // ── Scans and lookups, with the searches each one ran ────────────────────
  const jobs = byIdentity
    ? await pageAll((limit, offset) =>
        db
          .select()
          .from(schema.discoveryJobs)
          .where(eq(schema.discoveryJobs.identityId, identityId!))
          .orderBy(asc(schema.discoveryJobs.createdAt))
          .limit(limit)
          .offset(offset),
      )
    : empty;
  const jobIds = jobs.rows.map((j) => j.id);
  const queries: Array<{ jobId: string; queryText: string; sourceType: string; status: string; resultsCount: number; createdAt: Date }> = [];
  let queriesTruncated = false;
  for (let i = 0; i < jobIds.length && !queriesTruncated; i += PAGE) {
    const chunk = jobIds.slice(i, i + PAGE);
    const page = await pageAll((limit, offset) =>
      db
        .select({
          jobId: schema.discoveryQueries.jobId,
          queryText: schema.discoveryQueries.queryText,
          sourceType: schema.discoveryQueries.sourceType,
          status: schema.discoveryQueries.status,
          resultsCount: schema.discoveryQueries.resultsCount,
          createdAt: schema.discoveryQueries.createdAt,
        })
        .from(schema.discoveryQueries)
        .where(inArray(schema.discoveryQueries.jobId, chunk))
        .orderBy(asc(schema.discoveryQueries.createdAt), asc(schema.discoveryQueries.id))
        .limit(limit)
        .offset(offset),
    );
    queries.push(...page.rows);
    if (page.truncated || queries.length > ROW_CAP) {
      queries.length = Math.min(queries.length, ROW_CAP);
      queriesTruncated = true;
    }
  }
  const scansAndLookups = jobs.rows.map((j) => ({
    id: j.id,
    jobType: j.jobType,
    status: j.status,
    startedBy: j.createdBy,
    createdAt: j.createdAt,
    startedAt: j.startedAt,
    completedAt: j.completedAt,
    // What the app showed you for this job (scan progress/summary, lookup results).
    result: parseJson(j.resultJson),
    searches: queries
      .filter((q) => q.jobId === j.id)
      .map((q) => ({ query: q.queryText, sourceType: q.sourceType, status: q.status, resultsCount: q.resultsCount, at: q.createdAt })),
  }));
  note('scansAndLookups', scansAndLookups.length, jobs.truncated || queriesTruncated);

  // ── Usage events tied to the account ─────────────────────────────────────
  const events = await pageAll((limit, offset) =>
    db
      .select({
        eventName: schema.analyticsEvents.eventName,
        properties: schema.analyticsEvents.properties,
        browserId: schema.analyticsEvents.sessionId,
        at: schema.analyticsEvents.createdAt,
      })
      .from(schema.analyticsEvents)
      .where(eq(schema.analyticsEvents.userId, userId))
      .orderBy(asc(schema.analyticsEvents.createdAt), asc(schema.analyticsEvents.id))
      .limit(limit)
      .offset(offset),
  );
  note('usageEvents', events.rows.length, events.truncated);

  // ── Security log: the account's own entries, plus staff access to it ─────
  // Internal integrity fields (seq, prev/row hash) are omitted. On entries where the
  // actor is staff, the other party (target ids, justification) is redacted unless
  // the entry is staff access TO THIS account, which keeps its stated reason (the
  // same reason the account owner is emailed).
  const audit = await pageAll((limit, offset) =>
    db
      .select()
      .from(schema.auditLogs)
      .where(
        or(
          eq(schema.auditLogs.userId, userId),
          and(
            eq(schema.auditLogs.targetType, 'user'),
            eq(schema.auditLogs.targetId, userId),
            ne(schema.auditLogs.actor, 'user'),
          ),
        ),
      )
      .orderBy(asc(schema.auditLogs.seq))
      .limit(limit)
      .offset(offset),
  );
  const auditLog = audit.rows.map((r) => {
    const own = r.userId === userId;
    if (!own) {
      // Staff access to this account: who is redacted, what and why are kept.
      return { at: r.createdAt, actor: r.actor, action: r.action, target: 'your account', reason: r.justification };
    }
    const staffActionOnOthers = r.actor === 'admin' && !(r.targetType === 'user' && r.targetId === userId);
    return {
      at: r.createdAt,
      actor: r.actor,
      action: r.action,
      targetType: r.targetType,
      targetId: staffActionOnOthers ? '[redacted]' : r.targetId,
      reason: staffActionOnOthers ? (r.justification ? '[redacted]' : null) : r.justification,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
    };
  });
  note('auditLog', auditLog.length, audit.truncated);
  const consentHistory = audit.rows
    .filter((r) => r.userId === userId && (r.action === 'consent.grant' || r.action === 'consent.revoke'))
    .map((r) => ({ category: r.targetId, change: r.action === 'consent.grant' ? 'granted' : 'revoked', at: r.createdAt }));

  return {
    exportVersion: EXPORT_VERSION,
    format: EXPORT_FORMAT,
    generatedAt: new Date().toISOString(),
    account: { id: account.id, email: account.email },
    sections: {
      account,
      profile: profileOut,
      billing,
      signIn: {
        mfaEnabled: u.mfaEnabled,
        passkeys,
        sessions: sessions.rows,
        passwordResetRequests: passwordResets,
        emailVerificationLinks: emailVerifications,
      },
      // Same shape as GET /identities/me — POST /identities/import reads this section.
      identity: identitySnap,
      documents,
      consent: { current: consent, history: consentHistory },
      findings,
      suppressionRules,
      connections: { nodes: graphNodes, edges: graphEdges },
      actions,
      evidence,
      verifications,
      removalAuthorizations,
      removalMessages,
      monitoring,
      alerts,
      guidanceProgress: guidance,
      exposureHistory: exposure.rows,
      scansAndLookups,
      usageEvents: events.rows,
      auditLog,
    },
    meta: {
      sections: meta,
      rowCap: ROW_CAP,
      notes: [
        'Stored files (résumé originals, page snapshots, evidence uploads) are listed with their size, type and an authenticated download path rather than included in this file. Sign in and open the path on the TwinID API to download each one.',
        'Not included: your password hash, two-step secret, passkey public keys and the hashes of session, sign-in and reset tokens (credentials, not data about you); the security log hash chain; internal staff quality labels on findings.',
        'Sessions have no last-seen time: TwinID records when a session was created, when it expires or was ended, and its IP address and browser.',
        'Every list is complete unless meta.sections[name].truncated is true.',
      ],
    },
  };
}

/** GET /account/export: build, then audit (counts only). */
export async function exportData(userId: string, ctx: ReqCtx) {
  const doc = await buildExport(userId);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'account.export',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return doc;
}
