import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps } from './_shared.js';
import { users } from './identity.js';
import { actions } from './graph_actions.js';

/**
 * Agent-assisted removal (supersedes the brief §3 MVP deferral by explicit product
 * decision — see analysis/DECISION_auto_submission.md). TwinID acts as the user's
 * AUTHORIZED AGENT to submit removal requests on their behalf. This is opt-in: a
 * removal_authorization must exist and be active. Never promises removal.
 */

// One active authorization per user (the legal basis for acting as their agent).
export const removalAuthorizations = pgTable('removal_authorizations', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  authorizedName: text('authorized_name').notNull(), // whom we're authorized to act as
  ccClient: boolean('cc_client').default(false).notNull(), // CC the client on requests
  authorizedAt: timestamp('authorized_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ...timestamps,
});

// The correspondence thread for an agent-submitted removal: outbound request +
// every inbound broker response, linked to the action so status reflects reality.
export const removalMessages = pgTable('removal_messages', {
  id: primaryId(),
  actionId: uuid('action_id')
    .notNull()
    .references(() => actions.id, { onDelete: 'cascade' }),
  direction: text('direction').notNull(), // outbound | inbound
  replyToken: text('reply_token'), // set on outbound; inbound matches on it to route the reply
  fromAddr: text('from_addr'),
  toAddr: text('to_addr'),
  ccAddr: text('cc_addr'),
  subject: text('subject'),
  body: text('body'),
  externalId: text('external_id'), // email-provider message id
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  ...timestamps,
});
