import { z, type ZodTypeAny } from 'zod';
import { badRequest } from './errors.js';

const plural = (n: number | bigint, unit: string) => `${n} ${unit}(s)`;
const receivedType = (input: unknown): string =>
  input === null ? 'null' : Array.isArray(input) ? 'array' : Number.isNaN(input) ? 'nan' : typeof input;
const quote = (v: unknown) => (typeof v === 'string' ? `'${v}'` : String(v));

/**
 * Default messages in the wording zod 3 used, so the field→message pairs clients see
 * (the web shows some verbatim) did not change with the zod 4 upgrade. Only issues
 * without a schema-level message reach this map; anything not listed falls through
 * to zod's own default.
 */
const compatMessages: z.core.$ZodErrorMap = (iss) => {
  switch (iss.code) {
    case 'invalid_type':
      if (iss.input === undefined) return 'Required';
      if (iss.expected === 'int') return 'Expected integer, received float';
      return `Expected ${iss.expected}, received ${receivedType(iss.input)}`;
    case 'too_small':
    case 'too_big': {
      const small = iss.code === 'too_small';
      const n = small ? iss.minimum : iss.maximum;
      const bound = iss.exact ? 'exactly' : small ? 'at least' : 'at most';
      if (iss.origin === 'string') return `String must contain ${bound} ${plural(n, 'character')}`;
      if (iss.origin === 'array') return `Array must contain ${bound} ${plural(n, 'element')}`;
      if (iss.origin === 'number' || iss.origin === 'int') {
        const cmp = small ? 'greater than' : 'less than';
        return `Number must be ${iss.inclusive ? `${cmp} or equal to` : cmp} ${n}`;
      }
      return undefined;
    }
    case 'invalid_format':
      if (iss.format === 'regex') return 'Invalid';
      return `Invalid ${iss.format}`;
    case 'invalid_value':
      if (iss.values.length === 1) return `Invalid literal value, expected ${JSON.stringify(iss.values[0])}`;
      return `Invalid enum value. Expected ${iss.values.map(quote).join(' | ')}, received ${quote(iss.input)}`;
    default:
      return undefined;
  }
};

/**
 * Parse-or-throw at the boundary (§10: "validate all inputs with zod"). On failure
 * we surface a flat field→message map in `error.details` so the UI can show
 * per-field validation without parsing prose.
 */
export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data, { error: compatMessages });
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    throw badRequest('Validation failed', details);
  }
  return result.data;
}
