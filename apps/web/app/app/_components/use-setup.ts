'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type ConsentState, type IdentitySnapshot } from '../../../lib/api';

export const SIGNALS_NEEDED = 3;

export const CONSENT_COPY: Record<ConsentState['category'], { label: string; detail: string }> = {
  search_engines: { label: 'Search engines', detail: 'Public web results that mention your name, email, phone or username.' },
  data_brokers: { label: 'People-search sites', detail: 'Data-broker listings that publish addresses, relatives and phone numbers.' },
  breach: { label: 'Breach records', detail: 'Known data breaches and paste dumps that include your email.' },
  forums: { label: 'Forums', detail: 'Public forum posts and profiles that match your details.' },
  blogs: { label: 'Blogs and news', detail: 'Articles and blog posts that mention you.' },
  property_records: { label: 'Property records', detail: 'County and real-estate pages that show the addresses you added.' },
  business_records: { label: 'Business records', detail: 'State registries and directories that list the businesses you added.' },
};

export const CONSENT_ORDER: ConsentState['category'][] = [
  'search_engines',
  'data_brokers',
  'breach',
  'forums',
  'blogs',
  'property_records',
  'business_records',
];

export interface SetupState {
  signals: number | null;
  firstName: string | null;
  consents: ConsentState[] | null;
  identityError: string | null;
  consentError: string | null;
  loading: boolean;
  reload: () => Promise<void>;
}

function msg(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

/** Identity signal count + consent categories: the scan prerequisites. Each request fails on its own. */
export function useSetup(enabled = true): SetupState {
  const [signals, setSignals] = useState<number | null>(null);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [consents, setConsents] = useState<ConsentState[] | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);

  const reload = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const [ids, cons] = await Promise.allSettled([
      api.get<IdentitySnapshot[]>('/identities'),
      api.get<ConsentState[]>('/consent'),
    ]);
    if (ids.status === 'fulfilled') {
      const first = Array.isArray(ids.value) ? ids.value[0] : undefined;
      setSignals(first?.signalCount ?? 0);
      setFirstName(first?.identity?.preferredName || first?.identity?.legalFirstName || null);
      setIdentityError(null);
    } else if (ids.reason instanceof ApiError && ids.reason.code === 'not_found') {
      setSignals(0);
      setIdentityError(null);
    } else {
      setIdentityError(msg(ids.reason, 'Your profile could not be loaded.'));
    }
    if (cons.status === 'fulfilled') {
      setConsents(Array.isArray(cons.value) ? cons.value : []);
      setConsentError(null);
    } else {
      setConsentError(msg(cons.reason, 'Your consent settings could not be loaded.'));
    }
    setLoading(false);
  }, [enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { signals, firstName, consents, identityError, consentError, loading, reload };
}
