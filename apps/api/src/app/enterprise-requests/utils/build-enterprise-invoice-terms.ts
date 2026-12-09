import { convertUsdCentsToRupiah } from "../../exchange-rates/utils/convert-usd-cents-to-rupiah";
import { INVOICE_DUE_DAYS } from "../config/invoice-due-days";
import type { EnterpriseInvoiceTerms } from "../types/enterprise-invoice-terms";
import type { EnterpriseInvoiceTermsInput } from "../types/enterprise-invoice-terms-input";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * RNX-32 (D617 Q4): a first invoice of one month at the bundle version's USD price, converted at the approval's rate
 * exactly as a purchase is (convertUsdCentsToRupiah: cents x rate / 100, rounded up to the rupiah rounding step), with
 * the rate, its date and source copied, and due INVOICE_DUE_DAYS after the approval.
 */
export function buildEnterpriseInvoiceTerms({ monthlyPriceUsdCents, purchaseRate, approvedAt }: EnterpriseInvoiceTermsInput): EnterpriseInvoiceTerms {
  return {
    amountUsdCents: monthlyPriceUsdCents,
    exchangeRate: purchaseRate.rate,
    exchangeRateDate: purchaseRate.rateDate,
    exchangeRateSource: purchaseRate.source,
    amountRupiah: convertUsdCentsToRupiah({ usdCents: monthlyPriceUsdCents, rate: purchaseRate.rate }),
    dueAt: new Date(approvedAt.getTime() + INVOICE_DUE_DAYS * DAY_MS),
  };
}
