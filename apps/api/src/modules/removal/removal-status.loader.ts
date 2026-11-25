import { config } from '../../config.js';
import * as repo from './removal.repo.js';
import {
  classifyBrokerReply,
  deriveRemovalStatus,
  type RemovalStatus,
  type StoredVerificationStatus,
} from './removal-status.js';

/** Action states in which an agent-sent request has actually gone out. */
const SENT_STATES = new Set(['submitted', 'awaiting_response', 'responded', 'rejected']);

interface ActionLike {
  id: string;
  actionType: string;
  actionStatus: string;
  updatedAt: Date;
}

/**
 * Load the correspondence for an action and derive its honest display status
 * (see removal-status.ts). `steps` / `verification` are passed in by callers that
 * already loaded them.
 */
export async function loadRemovalStatus(args: {
  action: ActionLike | null;
  contentType: string | null;
  verification: { status: string; checkedAt: Date } | null;
  steps?: Array<{ status: string; completedAt: Date | null }>;
  jurisdiction?: string | null;
  /** Copy for a non-removable public record (see RemovalStatusInput.publicRecordDetail). */
  publicRecordDetail?: string | null;
  now?: Date;
}): Promise<RemovalStatus> {
  const { action } = args;
  const messages = action ? await repo.listMessages(action.id) : [];
  const inbound = messages.filter((m) => m.direction === 'inbound').at(-1) ?? null;

  let submittedAt: Date | null = null;
  if (action) {
    const outbound = messages.filter((m) => m.direction === 'outbound');
    // A confirmed send carries the provider's message id; rows written before that
    // was recorded are trusted only while the action is in a sent state.
    const confirmed = outbound.filter((m) => m.externalId).at(-1);
    if (confirmed) submittedAt = confirmed.receivedAt;
    else if (SENT_STATES.has(action.actionStatus) && outbound.length > 0) {
      submittedAt = outbound.at(-1)!.receivedAt;
    } else if (
      action.actionStatus === 'completed' &&
      (action.actionType === 'request_removal' || action.actionType === 'make_private')
    ) {
      // Manual flow: the user ticked off every step (including "send the request").
      const done = (args.steps ?? [])
        .map((s) => s.completedAt?.getTime() ?? 0)
        .reduce((a, b) => Math.max(a, b), 0);
      submittedAt = done > 0 ? new Date(done) : action.updatedAt;
    }
  }

  return deriveRemovalStatus({
    now: args.now,
    actionType: action?.actionType ?? null,
    actionStatus: action?.actionStatus ?? null,
    contentType: args.contentType,
    submittedAt,
    brokerReply: inbound ? { kind: classifyBrokerReply(inbound.body), at: inbound.receivedAt } : null,
    verification: args.verification
      ? { status: args.verification.status as StoredVerificationStatus, checkedAt: args.verification.checkedAt }
      : null,
    jurisdiction: args.jurisdiction,
    fallbackWindowDays: config.removal.responseWindowDays,
    publicRecordDetail: args.publicRecordDetail ?? null,
  });
}
