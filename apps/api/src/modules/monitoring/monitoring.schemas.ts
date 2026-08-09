import { z } from 'zod';

// No body for run/read triggers; the alert id comes from the path param.
export const markReadSchema = z.object({}).optional();

export type MarkReadInput = z.infer<typeof markReadSchema>;
