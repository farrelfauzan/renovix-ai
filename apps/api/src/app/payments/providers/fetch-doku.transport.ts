import type { DokuRequest } from "../types/doku-request";
import type { DokuResponse } from "../types/doku-response";
import type { DokuTransport } from "../types/doku-transport";

/**
 * The default DOKU transport (RNX-401): fetch to the validated base URL plus the adapter's path, with exactly the
 * named non-SNAP headers (Client-Id, Request-Id, Request-Timestamp, Request-Target, Signature, and Digest with a JSON
 * body), aborted after the call's total timeout (body read included). A redirect is never followed
 * (redirect: "manual"): the signed headers must not reach another host, and a 3xx answer is returned as a refusal.
 */
export class FetchDokuTransport implements DokuTransport {
  constructor(private readonly baseUrl: string) {}

  /** Sends the signed call; the HTTP status and the JSON body (undefined when it is not JSON). */
  async send(request: DokuRequest): Promise<DokuResponse> {
    const headers: Record<string, string> = {
      "Client-Id": request.clientId,
      "Request-Id": request.requestId,
      "Request-Timestamp": request.requestTimestamp,
      "Request-Target": request.path,
      Signature: request.signature,
      accept: "application/json",
    };
    if (request.digest !== null) Object.assign(headers, { Digest: request.digest, "content-type": "application/json" });
    const response = await fetch(`${this.baseUrl}${request.path}`, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(request.timeoutMs),
    });
    return { status: response.status, body: this.parseJson(await response.text()) };
  }

  private parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }
}
