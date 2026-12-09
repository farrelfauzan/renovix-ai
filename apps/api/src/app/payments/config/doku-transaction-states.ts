import type { ProviderPaymentState } from "../types/provider-payment-state";

/**
 * DOKU's `transaction.status` values (RNX-401) and the state each maps to; only this field decides (the RNX-399 spike:
 * `order.status` said ORDER_GENERATED or ORDER_EXPIRED for paid orders). FAILED closes the order as cancelled, so a
 * later SUCCESS on the same checkout still grants once through the late-grant path (decision on RNX-401). TIMEOUT and
 * REDIRECT are pending per DOKU's status docs. Any other value (REFUNDED included) is `unknown`.
 */
export const DOKU_TRANSACTION_STATES: Readonly<Record<string, ProviderPaymentState>> = {
  SUCCESS: "paid",
  PENDING: "pending",
  TIMEOUT: "pending",
  REDIRECT: "pending",
  EXPIRED: "expired",
  FAILED: "cancelled",
};
