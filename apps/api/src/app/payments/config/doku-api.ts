/**
 * DOKU's non-SNAP API as the adapter calls it (RNX-401, the RNX-399 spike): the Checkout payment, the status by
 * invoice number, the cancellation (its required `note`), and each call's total timeout. The base URL comes from
 * DOKU_BASE_URL (DOKU_ALLOWED_BASE_URLS).
 */
export const DOKU_API = {
  checkoutPath: "/checkout/v1/payment",
  statusPathPrefix: "/orders/v1/status/",
  cancelPath: "/checkout/v3/cancellations",
  cancelNote: "Renovix AI order not used",
  totalTimeoutMs: 10_000,
} as const;
