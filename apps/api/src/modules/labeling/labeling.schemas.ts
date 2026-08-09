import { z } from 'zod';

/**
 * Internal labeling tool (§9). The labeler tags a finding as a true/false/ambiguous
 * match, optionally noting the failure mode and whether it belongs to an eval set.
 */

export const LABELS = ['true_positive', 'false_positive', 'ambiguous'] as const;
export type Label = (typeof LABELS)[number];

export const BENCHMARK_SETS = ['benchmark', 'disambiguation'] as const;
export type BenchmarkSet = (typeof BENCHMARK_SETS)[number];

export const labelFindingSchema = z.object({
  label: z.enum(LABELS),
  failureMode: z.string().trim().min(1).max(500).optional(),
  inBenchmarkSet: z.enum(BENCHMARK_SETS).optional(),
});

export type LabelFindingInput = z.infer<typeof labelFindingSchema>;
