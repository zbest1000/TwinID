/** Client mirror of the API's US-only rule (the server stays authoritative). */
export function usDigits(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('+') && !trimmed.startsWith('+1')) return null;
  let d = trimmed.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? d : null;
}

export function formatUs(digits: string): string {
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** Why the input cannot be checked, or null when it looks like a US number. */
export function phoneProblem(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith('+') && !t.startsWith('+1')) return 'Only US numbers (+1) can be checked for now.';
  const d = t.replace(/\D/g, '');
  if (d.length < 10) return 'Enter all 10 digits of a US number.';
  if (!usDigits(t)) return 'That does not look like a US number. Enter 10 digits, like (512) 555-0199.';
  return null;
}
