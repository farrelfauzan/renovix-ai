import type { DokuRequest } from "./doku-request";
import type { DokuResponse } from "./doku-response";

/**
 * How the DOKU adapter reaches the API (RNX-401): one signed call. The default sends it with fetch; tests inject a
 * scripted one (no network). A failed or timed-out call throws.
 */
export interface DokuTransport {
  /** Sends the signed call; the answer whatever its HTTP status. */
  send(request: DokuRequest): Promise<DokuResponse>;
}
