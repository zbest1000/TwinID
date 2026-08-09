/**
 * GUARDRAILS — enforces the hard prohibitions from TwinID_BUILD_BRIEF.md §3.
 *
 * These are not configuration. They are invariants. Do not weaken them without
 * legal sign-off. Every function here throws a GuardrailViolation that the API
 * layer maps to a 4xx with a clear message, and that the agent should treat as
 * a signal to STOP rather than work around.
 */

export class GuardrailViolation extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'GuardrailViolation';
  }
}

/** Only US signups in MVP. Geo-block elsewhere. */
export function assertUsSignup(countryCode: string | undefined): void {
  const allowed = (process.env.ALLOWED_SIGNUP_COUNTRIES ?? 'US')
    .split(',')
    .map((c) => c.trim().toUpperCase());
  if (!countryCode || !allowed.includes(countryCode.toUpperCase())) {
    throw new GuardrailViolation(
      'signup_geo_blocked',
      'TwinID is available to US residents only in this release.',
    );
  }
}

/** The only permitted profile type in MVP is 'self'. No family/minor/exec profiles. */
export function assertSelfProfile(profileType: string): void {
  if (profileType !== 'self') {
    throw new GuardrailViolation(
      'profile_type_prohibited',
      'Only self-profiles are supported in this release. Family, minor, and executive profiles are not available.',
    );
  }
}

/** Discovery may only run on the verified account owner's own identity. */
export function assertOwnIdentity(requestUserId: string, identityOwnerId: string): void {
  if (requestUserId !== identityOwnerId) {
    throw new GuardrailViolation(
      'third_party_discovery_prohibited',
      'Discovery can only run on your own verified identity.',
    );
  }
}

/** Resume parsing is text-only. Reject any attempt to process image content. */
export function assertTextOnlyExtraction(extractionMode: string): void {
  if (extractionMode !== 'text') {
    throw new GuardrailViolation(
      'image_processing_prohibited',
      'Only text extraction is supported. Image, photo, and biometric processing are not available.',
    );
  }
}

/** Never accept third-party platform credentials. */
export function assertNoThirdPartyCredentials(payloadKeys: string[]): void {
  const banned = ['platformPassword', 'socialPassword', 'accountPassword', 'oauthToken'];
  const hit = payloadKeys.find((k) => banned.includes(k));
  if (hit) {
    throw new GuardrailViolation(
      'third_party_credentials_prohibited',
      'TwinID never accepts third-party account passwords or tokens.',
    );
  }
}

/** Reject any copy that promises removal. Run over generated templates + UI copy in tests. */
const PROHIBITED_PHRASES = [
  'erase you',
  'erase yourself',
  'guaranteed removal',
  'guarantee removal',
  'delete everything',
  'disappear from the internet',
  'remove you from the internet',
];

export function assertNoRemovalGuarantee(text: string): void {
  const lower = text.toLowerCase();
  const hit = PROHIBITED_PHRASES.find((p) => lower.includes(p));
  if (hit) {
    throw new GuardrailViolation(
      'removal_guarantee_prohibited',
      `Copy contains a prohibited removal-guarantee phrase: "${hit}".`,
    );
  }
}
