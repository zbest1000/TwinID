/**
 * BullMQ worker entrypoint (§11). Job types:
 *   identity_parse | discovery | screenshot_capture | risk_classification
 *   | verification | monitoring | report_generation | notification
 *
 * Every job must support: retry w/ backoff, dead-letter queue, structured error
 * logging, progress reporting, cancellation, and idempotency (dedup via content_hash).
 *
 * TODO(agent): register workers per milestone. Scaffold left intentionally minimal.
 */
export const JOB_TYPES = [
  'identity_parse',
  'discovery',
  'screenshot_capture',
  'risk_classification',
  'verification',
  'monitoring',
  'report_generation',
  'notification',
] as const;

export type JobType = (typeof JOB_TYPES)[number];
