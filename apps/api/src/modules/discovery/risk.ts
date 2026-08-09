import { compositeRisk, riskBandFor, type RiskSubScores, type MatchedSignal } from '@twinid/shared';

/**
 * Risk derivation (§8). Translates a finding's source type + matched signals + breach
 * data classes into six sub-scores and a plain-language explanation. Heuristic and
 * config-light for MVP; the composite uses the shared default weights.
 */

export interface RiskInput {
  sourceType: string; // search_engine | forum | blog | broker | breach
  signals: MatchedSignal[];
  breachDataClasses?: string[];
  hasPhone?: boolean;
  /** Result content (title + snippet) for §8 indicator detection. */
  text?: string;
}

export interface RiskResult extends RiskSubScores {
  overall: number;
  explanation: string;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

// §8 indicator detectors — drive sub-scores from what the content actually shows
// rather than source-type constants alone (audit F39).
const PHONE_RE = /\b\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/;
const ADDRESS_RE = /\b\d{1,6}\s+[\w.'-]+\s+(st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|ct|court|way|pl|place)\b/i;
const DOB_RE = /\b(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])[/-](?:19|20)\d\d\b/;
const PROFANITY_RE = /\b(damn|hell|idiot|hate|stupid|screw|wtf|sucks)\b/i;

export function deriveRisk(input: RiskInput): RiskResult {
  let privacy = 0;
  let security = 0;
  let reputation = 0;
  let employment = 0;
  const family = 0;
  const executive = 0; // minimal in MVP (§8)
  const reasons: string[] = [];
  const text = input.text ?? '';

  switch (input.sourceType) {
    case 'broker':
      privacy += 70;
      reasons.push('a data-broker listing can expose your address and contact details');
      break;
    case 'breach':
      security += 75;
      privacy += 35;
      reasons.push('your credentials appeared in a known data breach');
      break;
    case 'forum':
      reputation += 45;
      privacy += 20;
      reasons.push('public forum content is tied to your identity');
      break;
    case 'blog':
      reputation += 35;
      break;
    default:
      privacy += 25;
      reputation += 15;
  }

  // Detected indicators (§8). Brokers keep an address prior — they are address
  // aggregators by nature even when a snippet doesn't render the street.
  const phoneDetected = input.hasPhone || PHONE_RE.test(text);
  const addressDetected = input.sourceType === 'broker' || ADDRESS_RE.test(text);
  const hasEmail = input.signals.some((s) => s.type === 'email_exact');

  if (phoneDetected || hasEmail) {
    privacy += 15;
    security += 10;
    reasons.push('it includes a direct contact identifier');
  }
  if (addressDetected) {
    privacy += 15;
    reasons.push('it likely shows a home location');
  }
  if (DOB_RE.test(text)) {
    privacy += 15;
    security += 10;
    reasons.push('it exposes a date of birth');
  }
  if (input.signals.some((s) => s.type === 'employer')) {
    employment += 30;
    security += 10;
    reasons.push('it links you to your employer (useful for social engineering)');
  }
  if (PROFANITY_RE.test(text)) {
    reputation += 20;
    reasons.push('it contains language that could affect your professional reputation');
  }
  for (const cls of input.breachDataClasses ?? []) {
    if (/password|security question|secret/i.test(cls)) security += 15;
  }

  const sub: RiskSubScores = {
    privacy: clamp(privacy),
    security: clamp(security),
    reputation: clamp(reputation),
    employment: clamp(employment),
    family: clamp(family),
    executive: clamp(executive),
  };
  const overall = compositeRisk(sub);

  const band = riskBandFor(overall);
  const level = band === 'high' ? 'High' : band === 'moderate' ? 'Moderate' : 'Low';
  const explanation =
    reasons.length > 0
      ? `${level} risk — ${reasons.join('; ')}.`
      : `${level} risk based on where this appears.`;

  return { ...sub, overall, explanation };
}
