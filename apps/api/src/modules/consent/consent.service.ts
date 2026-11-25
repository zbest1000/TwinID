import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './consent.repo.js';
import {
  CONSENT_CATEGORIES,
  CONSENT_DESCRIPTIONS,
  type ConsentCategory,
  type UpdateConsentInput,
} from './consent.schemas.js';

/**
 * Consent (§2.1 #4): granular, revocable, server-enforced, fully audited. Scans
 * elsewhere call `repo.hasConsent` before touching a category — consent is the
 * gate, not a UI suggestion.
 */

export interface ConsentState {
  category: ConsentCategory;
  granted: boolean;
  /** Short display name for the category. */
  label: string;
  /** What granting this category lets TwinID do, in plain language. */
  description: string;
}

export async function getConsent(userId: string): Promise<ConsentState[]> {
  const grants = await repo.listForUser(userId);
  const byCategory = new Map(grants.map((g) => [g.category, g.granted]));
  // Default every category to false (no pre-checked consent).
  return CONSENT_CATEGORIES.map((category) => ({
    category,
    granted: byCategory.get(category) ?? false,
    ...CONSENT_DESCRIPTIONS[category],
  }));
}

export async function updateConsent(
  userId: string,
  input: UpdateConsentInput,
  ctx: ReqCtx,
): Promise<ConsentState[]> {
  for (const category of CONSENT_CATEGORIES) {
    const desired = input[category];
    if (desired === undefined) continue;
    const { changed } = await repo.setGrant(userId, category, desired);
    if (!changed) continue;
    await writeAudit({
      userId,
      actor: 'user',
      action: desired ? 'consent.grant' : 'consent.revoke',
      targetType: 'consent_category',
      targetId: category,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    await emitEvent(desired ? 'consent_granted' : 'consent_revoked', {
      userId,
      sessionId: ctx.sessionId,
    }, { category });
  }
  return getConsent(userId);
}
