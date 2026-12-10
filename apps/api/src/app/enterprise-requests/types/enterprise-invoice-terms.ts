import type { Decimal } from "@prisma/client/runtime/client";

/** RNX-32 (D617 Q4): a first invoice's frozen columns: both amounts, the rate with its date and source, and the due date. */
export type EnterpriseInvoiceTerms = {
  readonly amountUsdCents: number;
  readonly exchangeRate: Decimal;
  readonly exchangeRateDate: Date;
  readonly exchangeRateSource: string;
  readonly amountRupiah: number;
  readonly dueAt: Date;
};
