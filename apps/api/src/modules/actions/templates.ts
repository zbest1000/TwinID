import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import type { BrokerContact } from '../directory/contact.js';

/**
 * Generates the guided workflow for an action: ordered steps + (for removals) a
 * copy-paste email template. Every generated string is run through the
 * removal-guarantee guardrail (§3/§14) — we describe a *request*, never a promise.
 * MVP generates instructions only; the user submits them (no automated submission, §3).
 */

export type ActionType = 'keep' | 'monitor' | 'make_private' | 'request_removal';

export interface ActionContext {
  fullName: string | null;
  sourceName: string | null;
  sourceType: string | null;
  sourceUrl: string;
  optOutUrl: string | null;
  /** The broker directory's "who to contact" for this source, when it has one. */
  contact?: BrokerContact | null;
  // The specific matched identifier (e.g. the phone or email that was found), so the
  // removal request names the exact record instead of leaning on a flaky URL.
  matchedDetail?: { label: string; value: string } | null;
}

/**
 * A finding URL is only worth citing in a removal letter when it points at a SPECIFIC
 * listing. Search-results and paginated URLs (…?page=24, /search?q=…) are volatile and
 * misleading to the broker — the URL the user complained about was exactly this kind.
 */
function looksLikeListingUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (/\/(search|find|results?)(\/|$)/i.test(u.pathname)) return false;
    for (const p of ['page', 'q', 'query', 'search', 'term', 'start', 'offset']) {
      if (u.searchParams.has(p)) return false;
    }
    return u.pathname.replace(/\/+$/, '').length > 1; // not a bare domain
  } catch {
    return false;
  }
}

export interface GeneratedStep {
  title: string;
  instructions: string;
}

export interface GeneratedAction {
  title: string;
  summary: string;
  steps: GeneratedStep[];
  emailSubject?: string;
  emailBody?: string;
}

function guard(a: GeneratedAction): GeneratedAction {
  const blob = [a.title, a.summary, a.emailSubject ?? '', a.emailBody ?? '', ...a.steps.flatMap((s) => [s.title, s.instructions])].join('\n');
  assertNoRemovalGuarantee(blob);
  return a;
}

export const removalSubject = (fullName: string | null) =>
  `Personal information removal request — ${fullName ?? 'the account holder'}`;

const REQUIREMENT_STEP: Record<BrokerContact['requirements'][number]['key'], string> = {
  listing_url: 'the link to your listing',
  email_verification: 'an email address you can open, to confirm the request',
  phone_verification: 'a phone you can answer, to confirm the request',
  account: 'an account on the site (use as few details as you can)',
  id: 'a copy of an ID',
};

/** How to reach this broker, from the directory: the first steps of a removal request. */
function contactSteps(where: string, ctx: ActionContext): GeneratedStep[] {
  const c = ctx.contact;
  if (!c) {
    return [
      ctx.optOutUrl
        ? { title: 'Open the opt-out page', instructions: `Go to ${ctx.optOutUrl} and start the opt-out / suppression process.` }
        : { title: 'Find the removal/contact channel', instructions: `Locate the privacy, opt-out, or contact channel for ${where}.` },
      { title: 'Submit your request', instructions: 'Use the email template below (copy it), or fill out their opt-out form with the same details.' },
    ];
  }
  const site = c.handledBy?.name ?? where;
  const email = c.contactEmails[0];
  const steps: GeneratedStep[] = [];

  if (c.requirements.length > 0) {
    steps.push({
      title: 'Have these ready',
      instructions: `${site} may ask for: ${c.requirements.map((r) => REQUIREMENT_STEP[r.key]).join('; ')}.${c.idAdvice ? ` ${c.idAdvice}` : ''}`,
    });
  }
  const emailStep: GeneratedStep | null = email
    ? { title: `Email ${site}`, instructions: `Send the request below to ${email}. It already names you and the record.` }
    : null;
  const page = c.optOutUrl ?? c.contactUrl;
  const via = c.handledBy ? ` ${site} handles opt-outs for ${where}.` : '';
  const formStep: GeneratedStep | null = c.optOutUrl
    ? {
        title: 'Fill in the opt-out form',
        instructions: `Go to ${c.optOutUrl}.${via} Give only what it needs to find your record, using the same details as the request below.`,
      }
    : c.optOutOnListing
      ? { title: 'Use the control on your listing', instructions: `Open your listing on ${site} and choose its remove or opt-out option.` }
      : c.contactUrl
        ? { title: 'Use the contact page', instructions: `Go to ${c.contactUrl} and paste the request below.` }
        : null;
  const find: GeneratedStep = {
    title: 'Find the privacy contact',
    instructions: `We have no direct route on file for ${site}. Look for a privacy or contact link${c.privacyPolicyUrl ? ` in its privacy policy (${c.privacyPolicyUrl})` : ' on the site'} and send the request below.`,
  };

  switch (c.method) {
    case 'email':
      steps.push(emailStep ?? formStep ?? find);
      break;
    case 'online_and_email':
      steps.push(formStep ?? emailStep ?? find);
      if (formStep && emailStep) steps.push({ title: 'Or send it by email', instructions: `If the form does not work, email the request below to ${email}. You only need one of the two; mark this step done either way.` });
      break;
    case 'mail':
      steps.push({
        title: 'Send it by post or fax',
        instructions: `${site} takes requests by post or fax. ${page ? `Get the current address or number, and any form, from ${page}` : 'Look for the current address or number in its privacy policy'}, then send the request below.`,
      });
      break;
    case 'phone':
      steps.push({
        title: 'Ask by phone',
        instructions: `${site} handles requests by phone. ${page ? `Get the current number from ${page}.` : 'Look for the number on its contact page.'} Use the request below as your script, and note the date and any reference number.`,
      });
      break;
    case 'account_required':
      steps.push({
        title: 'Sign in and ask for removal',
        instructions: `${page ? `Start from ${page}. ` : ''}${site} wants you to have an account. Use as few details as you can${email ? `, or email the request below to ${email} instead` : ''}.`,
      });
      break;
    case 'none_known':
      steps.push({
        title: 'Ask anyway',
        instructions: `We do not know of an opt-out for ${site}.${email ? ` You can still write to ${email}` : ' You can still write to them'} with the request below. The best route is often to remove the record at the site it was copied from.`,
      });
      break;
    default:
      steps.push(formStep ?? emailStep ?? find);
  }
  return steps;
}

export function generateAction(type: ActionType, ctx: ActionContext): GeneratedAction {
  const who = ctx.fullName ?? 'the account holder';
  const where = ctx.sourceName ?? ctx.sourceUrl;

  switch (type) {
    case 'keep':
      return guard({
        title: 'Keep this finding',
        summary: 'You’ve chosen to leave this as-is. We’ll keep it in your inventory and flag it if it changes.',
        steps: [{ title: 'Acknowledge', instructions: 'No action needed. This finding stays in your inventory for reference.' }],
      });

    case 'monitor':
      return guard({
        title: 'Monitor this finding',
        summary: 'We’ll re-check this during your weekly scan and alert you if it changes or reappears.',
        steps: [
          { title: 'Add to monitoring', instructions: 'This finding will be included in your weekly re-scan.' },
          { title: 'Review alerts', instructions: 'If anything changes, you’ll get an alert and can decide what to do.' },
        ],
      });

    case 'make_private':
      return guard({
        title: 'Make this private',
        summary: `Tighten the privacy settings on the source so this is no longer public.`,
        steps: [
          { title: 'Open the source', instructions: `Go to ${ctx.sourceUrl} and sign in to the account that controls it.` },
          { title: 'Find privacy settings', instructions: 'Look for visibility, privacy, or audience controls for the relevant content.' },
          { title: 'Set to private', instructions: 'Restrict the content so it’s no longer publicly visible.' },
          { title: 'Capture evidence', instructions: 'Take a screenshot showing the new private setting and upload it here.' },
          { title: 'Verify', instructions: 'Run verification so we can confirm it’s no longer publicly reachable.' },
        ],
      });

    case 'request_removal': {
      const subject = removalSubject(ctx.fullName);
      const body = [
        `To whom it may concern at ${where},`,
        ``,
        `I am writing to request the removal of my personal information from your service.`,
        `I did not consent to its publication and would like it taken down.`,
        ``,
        `Under applicable privacy law — including the California Consumer Privacy Act as`,
        `amended by the CPRA, and similar state privacy statutes (and the EU/UK GDPR where`,
        `it applies) — I am exercising my rights to opt out of the sale and sharing of my`,
        `personal information and to have it deleted. Please treat this as a verifiable`,
        `consumer request and act within the timeframe your jurisdiction requires.`,
        ``,
        `Details:`,
        `• Name: ${who}`,
        ...(ctx.matchedDetail ? [`• ${ctx.matchedDetail.label}: ${ctx.matchedDetail.value}`] : []),
        looksLikeListingUrl(ctx.sourceUrl)
          ? `• Listing: ${ctx.sourceUrl}`
          : `• Where it appears: ${where} — please locate and remove the record matching the details above.`,
        ``,
        `Please confirm receipt of this request and the steps you will take. If you require`,
        `identity verification, let me know what you need.`,
        ``,
        `Thank you for your help.`,
        `${who}`,
      ].join('\n');

      const steps: GeneratedStep[] = [
        ...contactSteps(where, ctx),
        { title: 'Save a copy', instructions: 'Keep the confirmation email or reference number. Upload it here as evidence.' },
        { title: 'Wait the stated window', instructions: 'Most services act within a few business days to a few weeks.' },
        { title: 'Verify', instructions: 'Run verification to check whether the listing is gone.' },
      ];

      return guard({
        title: 'Request removal',
        summary: `Send a removal request to ${where}. TwinID generates the request — you send it. We don’t submit anything on your behalf.`,
        steps,
        emailSubject: subject,
        emailBody: body,
      });
    }
  }
}
