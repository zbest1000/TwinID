import type { GuidanceTopic } from '../../../../lib/api';

/**
 * Page-side copy for each protection plan. The plan itself (title, summary, steps,
 * limits) comes from GET /guidance/:topic; this only adds what the page must always
 * say next to it, and where the matching findings live.
 */
export interface TopicMeta {
  /** Short name for cards, breadcrumbs and toasts. */
  short: string;
  /** Stated plainly on the plan page, above the steps. */
  notes: string[];
  /** Findings this plan is about, if TwinID can find any. */
  findings?: { href: string; label: string };
}

const SSN_NOTE = 'TwinID never asks for, collects or stores your Social Security number or any other government ID number.';
const IRS_NOTE = 'IRS records are not public, so TwinID cannot check them. The steps below are things only you can do.';
const NOT_ADVICE = 'This is general information, not legal advice.';

export const TOPIC_META: Record<GuidanceTopic, TopicMeta> = {
  'government-id': {
    short: 'Government ID',
    notes: [SSN_NOTE, IRS_NOTE],
    findings: { href: '/app/findings?source=breach', label: 'See your breach findings' },
  },
  'tax-identity': {
    short: 'Tax identity',
    notes: [SSN_NOTE, IRS_NOTE],
  },
  'property-records': {
    short: 'Property records',
    notes: [
      'Public property records usually cannot be removed. TwinID finds where your address shows up, shows what each page exposes, and points you to the copies that can be removed.',
      NOT_ADVICE,
    ],
    findings: { href: '/app/findings?source=property_record', label: 'See your property records' },
  },
  'business-records': {
    short: 'Business records',
    notes: [
      'Official business filings usually cannot be removed. TwinID finds where your business shows up, shows what each page exposes, and points you to the copies that can be removed.',
      NOT_ADVICE,
    ],
    findings: { href: '/app/findings?source=business_record', label: 'See your business records' },
  },
};

/** "3 of 7 steps done". */
export function stepsDoneText(done: number, total: number): string {
  return `${done} of ${total} ${total === 1 ? 'step' : 'steps'} done`;
}
