/**
 * Email extraction for text-only résumé/document parsing.
 *
 * A naive `[\w.%+-]+@[\w.-]+\.\w{2,}` over noisy document text over-matches: it accepts
 * `a@b..c`, `.a@b.c`, version strings like `1.2.3@4.5`, keeps trailing punctuation, and
 * treats retina asset names (`logo@2x.png`) as addresses. Following HIBP's
 * EmailAddressExtractor approach — match liberally with a LABEL-AWARE candidate pattern,
 * then VALIDATE and drop the false positives. Purely lexical: no network, no verification,
 * no image/biometric input (§3 guardrail is enforced by the caller).
 */

// Candidate: conservative local part; domain as dot-joined labels that each start and end
// with an alphanumeric (so `a..b`, `-a`, `a-` domains never even match here).
const EMAIL_CANDIDATE =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+/g;

// A trailing token that alphabetic-TLD validation lets through but which is really a file,
// not an email (résumés cite "logo@2x.png", "sprite@3x.webp", "app.min.js").
const FILE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'ico', 'tiff', 'css', 'js', 'mjs', 'json',
  'xml', 'html', 'htm', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', 'gz',
  'mp4', 'mp3', 'wav', 'mov', 'ttf', 'otf', 'woff', 'woff2', 'exe', 'dll', 'md',
]);

export function isValidEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at <= 0) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  // Local part (unquoted): 1-64 chars, no leading/trailing/consecutive dots.
  if (local.length === 0 || local.length > 64) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;

  // Domain: ≤ 255 chars, ≥ 2 labels, each 1-63 chars without a leading/trailing hyphen.
  if (domain.length === 0 || domain.length > 255) return false;
  if (domain.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }

  // TLD: alphabetic, ≥ 2 chars, and not a common file extension (rejects `1.2@3.4`, `x@2x.png`).
  const tld = labels[labels.length - 1]!.toLowerCase();
  if (!/^[a-z]{2,}$/.test(tld) || FILE_EXTENSIONS.has(tld)) return false;

  return true;
}

/** Extract validated, de-duplicated, lower-cased email addresses from free text. */
export function extractEmails(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.match(EMAIL_CANDIDATE) ?? []) {
    // Regex can grab trailing sentence punctuation ("email me@x.com." / "(me@x.com)").
    const email = raw.replace(/[.,;:!?)\]}>"'’]+$/, '').toLowerCase();
    if (isValidEmail(email)) out.add(email);
  }
  return [...out];
}
