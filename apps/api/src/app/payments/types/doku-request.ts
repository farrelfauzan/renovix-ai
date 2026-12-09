/**
 * One signed DOKU call (RNX-401, non-SNAP): the method, the path (also the signed Request-Target), each header value
 * by name, the JSON body (null for a GET, which has no Digest), and the call's total timeout in milliseconds. The
 * transport sends exactly these headers; nothing else is copied into them.
 */
export type DokuRequest = {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly clientId: string;
  readonly requestId: string;
  readonly requestTimestamp: string;
  readonly signature: string;
  readonly digest: string | null;
  readonly body: string | null;
  readonly timeoutMs: number;
};
