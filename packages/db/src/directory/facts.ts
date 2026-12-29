import type { FactOrigin, OptOutMethod } from '../schema/_shared.js';
import { nameKey } from './normalize.js';

/**
 * What a reference (our curated list, the workbook, a state registry) states about one
 * broker. `undefined` = the reference says nothing; `null` = it says there is none.
 * Facts only — no field here carries a reference's prose.
 */
export interface BrokerFact {
  /** Stable key of the entry inside its reference (nameKey of its name there). */
  key: string;
  name: string;
  baseUrl?: string | null;
  optOutUrl?: string | null;
  privacyPolicyUrl?: string | null;
  contactEmails?: string[];
  contactUrl?: string | null;
  optOutMethod?: OptOutMethod | null;
  requiresEmailVerification?: boolean | null;
  requiresPhoneVerification?: boolean | null;
  requiresId?: boolean | null;
  requiresAccount?: boolean | null;
  requiresListingUrl?: boolean | null;
  optOutOnListing?: boolean;
  /** `key` of the entry whose opt-out covers this one. */
  parentKey?: string | null;
  jurisdiction?: string | null;
  removalNotes?: string | null; // curated list only: TwinID's own words
  removalSupported?: boolean;
  priorityTier?: number;
  /** Only used when the record is created. */
  onCreate?: { sourceType?: string; scanEnabled?: boolean; riskCategory?: string };
}

export interface FactSet {
  origin: FactOrigin;
  sourceUrl: string | null;
  /** The reference's own "updated" date when it states one, e.g. "October 2024". */
  sourceLabel: string | null;
  retrievedAt: string; // ISO
  facts: BrokerFact[];
}

/** Fields an import may fill, update or suggest. */
export const FACT_FIELDS = [
  'baseUrl',
  'optOutUrl',
  'optOutMethod',
  'parentSourceId',
  'contactEmails',
  'contactUrl',
  'privacyPolicyUrl',
  'requiresEmailVerification',
  'requiresPhoneVerification',
  'requiresId',
  'requiresAccount',
  'requiresListingUrl',
  'optOutOnListing',
  'jurisdiction',
  'removalNotes',
  'removalSupported',
  'priorityTier',
] as const;
export type FactField = (typeof FACT_FIELDS)[number];

/**
 * TwinID's own "do these first" list: large people-search sites and data companies whose
 * records feed many smaller sites. Everything else starts at tier 3 (tier 2 when another
 * record depends on its opt-out, or when it is in the curated set).
 */
const TIER_ONE = new Set(
  [
    'Spokeo',
    'Whitepages',
    'BeenVerified',
    'Intelius',
    'Radaris',
    'MyLife',
    'TruePeopleSearch',
    'FastPeopleSearch',
    'PeopleConnect',
    'PeopleFinders',
    'LexisNexis',
    'Acxiom',
    'InfoTracer',
  ].map(nameKey),
);

export const isTierOne = (name: string): boolean => TIER_ONE.has(nameKey(name));
