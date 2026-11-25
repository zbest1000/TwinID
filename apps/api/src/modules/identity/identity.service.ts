import { FunnelEvent } from '@twinid/shared';
import { assertSelfProfile } from '../../shared/guardrails.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './identity.repo.js';

/**
 * Identity profile orchestration (brief feature #2). MVP invariants:
 *  - exactly one identity per user, profile_type always 'self' (guardrail),
 *  - every mutation is audit-logged,
 *  - crossing ≥3 distinct signals emits `completed_identity_entry` exactly once.
 */

const ONBOARDING_IDENTITY_READY = 'identity_signals_ready';

async function fullIdentity(identityId: string) {
  const [identity, aliases, emails, phones, locations, employers, schools, businesses, properties, signals] =
    await Promise.all([
      repo.getById(identityId),
      repo.listAliases(identityId),
      repo.listEmails(identityId),
      repo.listPhones(identityId),
      repo.listLocations(identityId),
      repo.listEmployers(identityId),
      repo.listSchools(identityId),
      repo.listBusinesses(identityId),
      repo.listProperties(identityId),
      repo.signalCount(identityId),
    ]);
  return {
    identity,
    aliases,
    emails,
    phones,
    locations,
    employers,
    schools,
    businesses,
    properties,
    signalCount: signals,
  };
}

export async function getMyIdentity(userId: string) {
  const identity = await repo.getByUserId(userId);
  if (!identity) return null;
  return fullIdentity(identity.id);
}

export async function createIdentity(
  userId: string,
  fields: Parameters<typeof repo.create>[1],
  ctx: ReqCtx,
) {
  // §3 guardrail: only 'self' profiles. (profileType is never accepted from input.)
  assertSelfProfile('self');
  const existing = await repo.getByUserId(userId);
  if (existing) throw conflict('You already have an identity profile.');
  const identity = await repo.create(userId, fields);
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'identity.create',
    targetType: 'identity',
    targetId: identity.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await maybeEmitSignalsReady(userId, identity.id, ctx);
  return fullIdentity(identity.id);
}

export async function updateIdentity(
  userId: string,
  identityId: string,
  fields: Parameters<typeof repo.update>[1],
  ctx: ReqCtx,
) {
  await assertOwned(userId, identityId);
  const updated = await repo.update(identityId, fields);
  if (!updated) throw notFound('Identity not found.');
  await writeAudit({
    userId,
    identityId,
    actor: 'user',
    action: 'identity.update',
    targetType: 'identity',
    targetId: identityId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await maybeEmitSignalsReady(userId, identityId, ctx);
  return fullIdentity(identityId);
}

type AddFn<T> = (identityId: string, value: T) => Promise<unknown>;

async function addSignal<T>(
  userId: string,
  identityId: string,
  kind: string,
  add: AddFn<T>,
  value: T,
  ctx: ReqCtx,
) {
  await assertOwned(userId, identityId);
  const created = await add(identityId, value);
  await writeAudit({
    userId,
    identityId,
    actor: 'user',
    action: `identity.add_${kind}`,
    targetType: kind,
    targetId: (created as { id?: string }).id ?? null,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await maybeEmitSignalsReady(userId, identityId, ctx);
  // Return the full identity snapshot so the client can sync state in one round-trip.
  return fullIdentity(identityId);
}

export const addAlias = (u: string, i: string, v: Parameters<typeof repo.addAlias>[1], c: ReqCtx) =>
  addSignal(u, i, 'alias', repo.addAlias, v, c);
export const addEmail = (u: string, i: string, v: Parameters<typeof repo.addEmail>[1], c: ReqCtx) =>
  addSignal(u, i, 'email', repo.addEmail, v, c);
export const addPhone = (u: string, i: string, v: Parameters<typeof repo.addPhone>[1], c: ReqCtx) =>
  addSignal(u, i, 'phone', repo.addPhone, v, c);
export const addLocation = (u: string, i: string, v: Parameters<typeof repo.addLocation>[1], c: ReqCtx) =>
  addSignal(u, i, 'location', repo.addLocation, v, c);
export const addEmployer = (u: string, i: string, v: Parameters<typeof repo.addEmployer>[1], c: ReqCtx) =>
  addSignal(u, i, 'employer', repo.addEmployer, v, c);
export const addSchool = (u: string, i: string, v: Parameters<typeof repo.addSchool>[1], c: ReqCtx) =>
  addSignal(u, i, 'school', repo.addSchool, v, c);
// Own identity only: the business/property must be the user's own (§3). The audit
// entry records the row id only — never the street address.
export const addBusiness = (u: string, i: string, v: Parameters<typeof repo.addBusiness>[1], c: ReqCtx) =>
  addSignal(u, i, 'business', repo.addBusiness, v, c);
export const addProperty = (u: string, i: string, v: Parameters<typeof repo.addProperty>[1], c: ReqCtx) =>
  addSignal(u, i, 'property', repo.addProperty, v, c);

export async function deleteSubResource(
  userId: string,
  identityId: string,
  table: Parameters<typeof repo.deleteSubResource>[0],
  itemId: string,
  ctx: ReqCtx,
) {
  await assertOwned(userId, identityId);
  const ok = await repo.deleteSubResource(table, identityId, itemId);
  if (!ok) throw notFound('Item not found.');
  await writeAudit({
    userId,
    identityId,
    actor: 'user',
    action: `identity.delete_${table}`,
    targetType: table,
    targetId: itemId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return fullIdentity(identityId);
}

async function assertOwned(userId: string, identityId: string): Promise<void> {
  const identity = await repo.getById(identityId);
  if (!identity || identity.userId !== userId) throw notFound('Identity not found.');
}

async function maybeEmitSignalsReady(userId: string, identityId: string, ctx: ReqCtx) {
  const count = await repo.signalCount(identityId);
  if (count < 3) return;
  const status = await repo.getOnboardingStatus(userId);
  if (status === ONBOARDING_IDENTITY_READY) return; // emit once
  await repo.setOnboardingStatus(userId, ONBOARDING_IDENTITY_READY);
  await emitEvent(FunnelEvent.COMPLETED_IDENTITY_ENTRY, {
    userId,
    sessionId: ctx.sessionId,
  }, { signalCount: count });
}
