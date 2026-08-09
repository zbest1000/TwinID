// Standard API response envelope — every endpoint returns this shape (§10).
export interface ApiEnvelope<T> {
  data: T | null;
  error: ApiError | null;
  request_id: string;
  timestamp: string;
}

export interface ApiError {
  code: string;
  message: string;
  details?: unknown;
}

export function ok<T>(data: T, requestId: string): ApiEnvelope<T> {
  return { data, error: null, request_id: requestId, timestamp: new Date().toISOString() };
}

export function fail(error: ApiError, requestId: string): ApiEnvelope<never> {
  return {
    data: null as never,
    error,
    request_id: requestId,
    timestamp: new Date().toISOString(),
  };
}

// Activation funnel event names (§2.2). Emit these from the relevant flows.
export const FunnelEvent = {
  VISITED: 'visited',
  STARTED_SCAN: 'started_scan',
  COMPLETED_IDENTITY_ENTRY: 'completed_identity_entry', // >=3 signals
  COMPLETED_INITIAL_SCAN: 'completed_initial_scan',
  REVIEWED_FIRST_FINDING: 'reviewed_first_finding',
  CONFIRMED_FIRST_FINDING: 'confirmed_first_finding',
  CREATED_FIRST_ACTION: 'created_first_action',
  VERIFIED_FIRST_REMOVAL: 'verified_first_removal',
  UPGRADED_TO_PAID: 'upgraded_to_paid',
} as const;

export type FunnelEventName = (typeof FunnelEvent)[keyof typeof FunnelEvent];
