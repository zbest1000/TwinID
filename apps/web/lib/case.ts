/**
 * snake_case ↔ camelCase conversion at the API boundary. Backend speaks snake_case
 * over the wire; the React app uses camelCase (see NAMING_CONVENTIONS rules).
 */

type Json = unknown;

const toCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const toSnake = (s: string) =>
  s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/([0-9]+)/g, (m) => `_${m}`).replace(/__/g, '_');

export function keysToCamel(input: Json): Json {
  if (Array.isArray(input)) return input.map(keysToCamel);
  if (input && typeof input === 'object') {
    return Object.fromEntries(
      Object.entries(input as Record<string, Json>).map(([k, v]) => [toCamel(k), keysToCamel(v)]),
    );
  }
  return input;
}

export function keysToSnake(input: Json): Json {
  if (Array.isArray(input)) return input.map(keysToSnake);
  if (input && typeof input === 'object') {
    return Object.fromEntries(
      Object.entries(input as Record<string, Json>).map(([k, v]) => [toSnake(k), keysToSnake(v)]),
    );
  }
  return input;
}
