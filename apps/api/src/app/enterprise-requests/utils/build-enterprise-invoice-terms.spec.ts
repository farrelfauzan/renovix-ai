import { Decimal } from "@prisma/client/runtime/client";
import { buildEnterpriseInvoiceTerms } from "./build-enterprise-invoice-terms";

// RNX-32 (D617 Q4): the first invoice is one month at the USD price x the approval's rate, rounded up to Rp1.000 like a
// purchase (convertUsdCentsToRupiah), with the rate copied and the due date 7 days after the approval.
describe("buildEnterpriseInvoiceTerms (RNX-32)", () => {
  const inputRate = { rate: new Decimal("16543.21"), rateDate: new Date("2026-12-08"), source: "frankfurter" };
  const inputApprovedAt = new Date("2026-12-09T03:04:05.678Z");

  it("USD 2,500.00 at 16543.21: 41,358,025 rupiah rounded up to 41,359,000; the rate, its date and source copied", () => {
    const actual = buildEnterpriseInvoiceTerms({ monthlyPriceUsdCents: 250_000, purchaseRate: inputRate, approvedAt: inputApprovedAt });

    expect(actual).toEqual({
      amountUsdCents: 250_000,
      exchangeRate: inputRate.rate,
      exchangeRateDate: inputRate.rateDate,
      exchangeRateSource: "frankfurter",
      amountRupiah: 41_359_000,
      dueAt: new Date("2026-12-16T03:04:05.678Z"),
    });
  });

  it("an amount already on a whole Rp1.000 stays as it is", () => {
    const actual = buildEnterpriseInvoiceTerms({ monthlyPriceUsdCents: 100, purchaseRate: { ...inputRate, rate: new Decimal("16000") }, approvedAt: inputApprovedAt });

    expect(actual.amountRupiah).toBe(16_000);
  });
});
