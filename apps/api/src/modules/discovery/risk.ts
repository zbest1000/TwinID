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
  hasAddressLikely?: boolean;
}

export interface RiskResult extends RiskSubScores {
  overall: number;
  explanation: string;
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function deriveRisk(input: RiskInput): RiskResult {
  let privacy = 0;
  let security = 0;
  let reputation = 0;
  let employment = 0;
  const family = 0;
  const executive = 0; // minimal in MVP (§8)
  const reasons: string[] = [];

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

  if (input.hasPhone || input.signals.some((s) => s.type === 'email_exact')) {
    privacy += 15;
    security += 10;
    reasons.push('it includes a direct contact identifier');
  }
  if (input.hasAddressLikely) {
    privacy += 15;
    reasons.push('it likely shows a home location');
  }
  if (input.signals.some((s) => s.type === 'employer')) {
    employment += 30;
    security += 10;
    reasons.push('it links you to your employer (useful for social engineering)');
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
