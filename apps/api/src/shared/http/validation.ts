import { z, type ZodTypeAny } from 'zod';
import { badRequest } from './errors.js';

/**
 * Parse-or-throw at the boundary (§10: "validate all inputs with zod"). On failure
 * we surface a flat field→message map in `error.details` so the UI can show
 * per-field validation without parsing prose.
 */
export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    throw badRequest('Validation failed', details);
  }
  return result.data;
}
