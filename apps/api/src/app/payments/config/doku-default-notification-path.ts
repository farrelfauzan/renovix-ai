/**
 * The Request-Target DOKU signs on a notification when DOKU_NOTIFICATION_PATH is unset (RNX-401): the path of the
 * notification URL set in DOKU (https://api.renovix.id/api/v1/webhooks/payments, D560). The live test (AC 9) confirms it.
 */
export const DOKU_DEFAULT_NOTIFICATION_PATH = "/api/v1/webhooks/payments";
