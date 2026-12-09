import { createHmac } from "node:crypto";
import { DOKU_SIGNATURE_PREFIX } from "../config/doku-signature-prefix";
import type { DokuSignatureInput } from "../types/doku-signature-input";

/**
 * DOKU's non-SNAP signature (RNX-401; developers.doku.com, "Signature Component from Request Header" and "Sample
 * Code"): the lines `Client-Id:…`, `Request-Id:…`, `Request-Timestamp:…`, `Request-Target:…` and, when there is a
 * body, `Digest:…`, joined with "\n" (no trailing newline), HMAC-SHA256 under the secret key, base64, prefixed
 * `HMACSHA256=`.
 */
export function buildDokuSignature(input: DokuSignatureInput): string {
  const lines = [
    `Client-Id:${input.clientId}`,
    `Request-Id:${input.requestId}`,
    `Request-Timestamp:${input.requestTimestamp}`,
    `Request-Target:${input.requestTarget}`,
    ...(input.digest === null ? [] : [`Digest:${input.digest}`]),
  ];
  return DOKU_SIGNATURE_PREFIX + createHmac("sha256", input.secretKey).update(lines.join("\n")).digest("base64");
}
