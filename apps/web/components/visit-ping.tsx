'use client';

import { useEffect } from 'react';
import { api } from '../lib/api';

// Same localStorage key lib/api.ts uses for the x-session-id header, so the
// funnel event and subsequent API calls share one anonymous session id.
const SESSION_KEY = 'twinid_sid';

// Module-level guard: fire once per page load (also absorbs StrictMode's
// double-mount in development).
let fired = false;

/**
 * Instruments the top of the activation funnel (DoD #12): one `visited` event
 * per landing-page load. Fire-and-forget — the endpoint may not be deployed yet
 * (404) and analytics must never break the landing page.
 */
export function VisitPing() {
  useEffect(() => {
    if (fired) return;
    fired = true;
    let sessionId: string | null = null;
    try {
      sessionId = window.localStorage.getItem(SESSION_KEY);
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        window.localStorage.setItem(SESSION_KEY, sessionId);
      }
    } catch {
      // Storage blocked (private mode) — send a throwaway id instead of nothing.
      sessionId = crypto.randomUUID();
    }
    void api.post('/analytics/visited', { sessionId }).catch(() => undefined);
  }, []);
  return null;
}
