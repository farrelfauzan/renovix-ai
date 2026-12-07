import { createHash, createHmac } from "node:crypto";
import { dokuFixtures as fx } from "./doku-fixtures";

type NotificationHeaderValues = { readonly requestId?: string; readonly requestTimestamp?: string; readonly clientId?: string; readonly secretKey?: string; readonly target?: string };

/**
 * RNX-401: the headers of a DOKU notification for these raw bytes, signed independently of the adapter's code by the
 * documented algorithm (Client-Id, Request-Id, Request-Timestamp, Request-Target, Digest = base64 SHA-256 of the body,
 * joined by "\n", HMAC-SHA256 base64, `HMACSHA256=`). Defaults: the docs' sample header values with the timestamp now,
 * the test secret and the configured notification path.
 */
export function signDokuNotification(rawBody: string | Buffer, values: NotificationHeaderValues = {}): Record<string, string> {
  const clientId = values.clientId ?? fx.notification.headers.clientId;
  const requestId = values.requestId ?? fx.notification.headers.requestId;
  const requestTimestamp = values.requestTimestamp ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const digest = createHash("sha256").update(rawBody).digest("base64");
  const components = `Client-Id:${clientId}\nRequest-Id:${requestId}\nRequest-Timestamp:${requestTimestamp}\nRequest-Target:${values.target ?? fx.config.notificationPath}\nDigest:${digest}`;
  const signature = `HMACSHA256=${createHmac("sha256", values.secretKey ?? fx.config.secretKey).update(components).digest("base64")}`;
  return { "client-id": clientId, "request-id": requestId, "request-timestamp": requestTimestamp, signature };
}
