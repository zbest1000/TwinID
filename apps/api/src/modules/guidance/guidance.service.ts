import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as repo from './guidance.repo.js';
import {
  GUIDANCE_TOPICS,
  guidanceContent,
  isGuidanceTopic,
  isPlanComplete,
  type GuidanceTopic,
  type GuidanceTopicContent,
} from './guidance.content.js';

export interface GuidanceView extends GuidanceTopicContent {
  /** Step ids this user has marked done (empty when they have no identity profile yet). */
  completed: string[];
  /** True when every non-optional step is completed. */
  planComplete: boolean;
}

function topicOr404(topic: string): GuidanceTopic {
  if (!isGuidanceTopic(topic)) throw notFound('Unknown guidance topic.');
  return topic;
}

/** GET /guidance — the topics, without steps. */
export function listTopics() {
  return GUIDANCE_TOPICS.map((t) => {
    const c = guidanceContent(t);
    return { topic: c.topic, title: c.title, summary: c.summary, stepCount: c.steps.length };
  });
}

export async function view(userId: string, rawTopic: string): Promise<GuidanceView> {
  const topic = topicOr404(rawTopic);
  const identity = await identityRepo.getByUserId(userId);
  const completed = identity ? await repo.completedSteps(identity.id, topic) : [];
  const content = guidanceContent(topic);
  // Only report ids that still exist in the content (a renamed step drops out).
  const known = new Set(content.steps.map((s) => s.id));
  const done = completed.filter((id) => known.has(id));
  return { ...content, completed: done, planComplete: isPlanComplete(topic, done) };
}

/** Whether the user has completed the government-ID protection plan (drives next-action). */
export async function governmentIdPlanComplete(identityId: string): Promise<boolean> {
  return isPlanComplete('government-id', await repo.completedSteps(identityId, 'government-id'));
}

export async function setStep(
  userId: string,
  rawTopic: string,
  stepId: string,
  done: boolean,
  ctx: ReqCtx,
): Promise<GuidanceView> {
  const topic = topicOr404(rawTopic);
  if (!guidanceContent(topic).steps.some((s) => s.id === stepId)) throw notFound('Unknown guidance step.');
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile first.');
  const changed = done
    ? await repo.markComplete(identity.id, topic, stepId)
    : await repo.unmarkComplete(identity.id, topic, stepId);
  if (changed) {
    await writeAudit({
      userId,
      identityId: identity.id,
      actor: 'user',
      action: done ? 'guidance.step_complete' : 'guidance.step_undo',
      targetType: 'guidance_step',
      targetId: `${topic}:${stepId}`,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  }
  return view(userId, topic);
}
