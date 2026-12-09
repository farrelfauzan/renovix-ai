/** The headers of a DOKU HTTP notification the adapter reads (RNX-401), as Node lowercases them. */
export const DOKU_NOTIFICATION_HEADER_NAMES = {
  clientId: "client-id",
  requestId: "request-id",
  requestTimestamp: "request-timestamp",
  signature: "signature",
} as const;
