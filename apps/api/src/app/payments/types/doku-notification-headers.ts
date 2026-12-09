/** The headers a DOKU HTTP notification must carry (RNX-401), each a single value. */
export type DokuNotificationHeaders = {
  readonly clientId: string;
  readonly requestId: string;
  readonly requestTimestamp: string;
  readonly signature: string;
};
