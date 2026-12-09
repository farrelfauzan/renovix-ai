import { DOKU_NOTIFICATION_HEADER_NAMES } from "../config/doku-notification-header-names";
import type { WebhookRequest } from "../types/webhook-request";

/**
 * The id of one DOKU notification (RNX-401): the Request-Id header, which DOKU documents as a unique random string it
 * generates "to make sure no duplicate notification" (non-SNAP notification sample). The one place that names the
 * field: the live notification test (AC 9) confirms or changes it here. Null when absent or repeated. A replay is
 * stopped by the grant's own idempotency (order paid once, one ledger key), so this id is neither stored nor logged.
 */
export function readDokuNotificationId(headers: WebhookRequest["headers"]): string | null {
  const value = headers[DOKU_NOTIFICATION_HEADER_NAMES.requestId];
  return typeof value === "string" && value.length > 0 ? value : null;
}
