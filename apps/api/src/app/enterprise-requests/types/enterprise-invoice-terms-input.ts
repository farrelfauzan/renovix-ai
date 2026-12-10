import type { PurchaseRate } from "../../exchange-rates/types/purchase-rate";

/** RNX-32: what a first invoice is computed from: the bundle version's monthly USD price, the rate at approval and when. */
export type EnterpriseInvoiceTermsInput = {
  readonly monthlyPriceUsdCents: number;
  readonly purchaseRate: PurchaseRate;
  readonly approvedAt: Date;
};
