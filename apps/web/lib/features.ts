'use client';

/**
 * What this TwinID deployment can really do, from the API's public GET /features.
 * Anything not ready is shown as "Coming soon" instead of being offered.
 *
 * Fetched once per page load and cached in memory. Until it arrives, or if it fails,
 * the SAFE DEFAULT applies: every optional capability is treated as NOT available, so
 * nothing unavailable is ever advertised by default. A failed fetch is not cached, so
 * the next caller tries again.
 */
import { useEffect, useState } from 'react';

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface Features {
  billing: { paidPlans: boolean; testMode: boolean };
  agentSubmission: boolean;
  accountLookup: boolean;
  phoneLookup: boolean;
  breachLookup: boolean;
  liveSearch: boolean;
  evidenceCapture: boolean;
  ssnMatching: boolean;
  internationalNumbers: boolean;
  regions: string[];
  /** Results come from example data (dev/demo only). */
  demoData: boolean;
}

/** Unknown = not available. */
export const SAFE_FEATURES: Features = Object.freeze({
  billing: Object.freeze({ paidPlans: false, testMode: false }),
  agentSubmission: false,
  accountLookup: false,
  phoneLookup: false,
  breachLookup: false,
  liveSearch: false,
  evidenceCapture: false,
  ssnMatching: false,
  internationalNumbers: false,
  regions: ['US'],
  demoData: false,
}) as Features;

let cached: Features | null = null;
let inflight: Promise<Features | null> | null = null;

const bool = (v: unknown) => v === true;

/** Keep only well-formed `true`s: anything missing or odd stays "not available". */
function sanitize(raw: unknown): Features {
  const d = (raw ?? {}) as Record<string, unknown>;
  const billing = (d.billing ?? {}) as Record<string, unknown>;
  return {
    billing: { paidPlans: bool(billing.paidPlans), testMode: bool(billing.testMode) },
    agentSubmission: bool(d.agentSubmission),
    accountLookup: bool(d.accountLookup),
    phoneLookup: bool(d.phoneLookup),
    breachLookup: bool(d.breachLookup),
    liveSearch: bool(d.liveSearch),
    evidenceCapture: bool(d.evidenceCapture),
    ssnMatching: bool(d.ssnMatching),
    internationalNumbers: bool(d.internationalNumbers),
    regions: Array.isArray(d.regions) ? d.regions.filter((r): r is string => typeof r === 'string') : ['US'],
    demoData: bool(d.demoData),
  };
}

/** Fetch /features once (shared by every caller); null when it could not be loaded. */
export function loadFeatures(): Promise<Features | null> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetch(`${BASE_URL}/features`, { credentials: 'omit' })
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: unknown };
        if (!body?.data) return null;
        cached = sanitize(body.data);
        return cached;
      })
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * `features` is always usable: the safe default until the real answer arrives.
 * `ready` turns true once we have an answer (or gave up), so a page can show a
 * skeleton instead of flashing "Coming soon" before switching to the real feature.
 */
export function useFeatures(): { features: Features; ready: boolean } {
  const [state, setState] = useState<{ features: Features; ready: boolean }>(() =>
    cached ? { features: cached, ready: true } : { features: SAFE_FEATURES, ready: false },
  );
  useEffect(() => {
    if (cached) return;
    let alive = true;
    void loadFeatures().then((f) => {
      if (alive) setState({ features: f ?? SAFE_FEATURES, ready: true });
    });
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
