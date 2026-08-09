import { z } from 'zod';

/** Source registry health states the admin may set. */
export const SOURCE_HEALTH_STATUSES = ['healthy', 'degraded', 'down'] as const;

// PATCH /admin/source-registry/:id — at least one patchable field required.
export const updateSourceSchema = z
  .object({
    healthStatus: z.enum(SOURCE_HEALTH_STATUSES).optional(),
    recheckIntervalDays: z.number().int().min(1).max(365).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Provide at least one field to update.',
  });

export type UpdateSourceInput = z.infer<typeof updateSourceSchema>;

// POST /admin/break-glass — justification is REQUIRED (§12 admin break-glass).
export const breakGlassSchema = z.object({
  targetUserId: z.string().uuid({ message: 'targetUserId must be a valid user id.' }),
  justification: z
    .string()
    .trim()
    .min(1, { message: 'A justification is required for break-glass access.' }),
});

export type BreakGlassInput = z.infer<typeof breakGlassSchema>;
