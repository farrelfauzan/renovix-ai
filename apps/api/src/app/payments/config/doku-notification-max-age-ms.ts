/**
 * How far a DOKU notification's Request-Timestamp may be from our clock, either way, in milliseconds (RNX-401). DOKU
 * documents no window; ±10 minutes allows clock skew and a slow delivery while refusing an old captured call. A
 * notification refused for its age changes nothing: the reconciliation job still checks the order's status.
 */
export const DOKU_NOTIFICATION_MAX_AGE_MS = 10 * 60_000;
