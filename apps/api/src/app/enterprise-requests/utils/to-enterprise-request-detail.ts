import type { EnterpriseRequestDetail } from "../types/enterprise-request-detail";
import type { EnterpriseRequestWithRelations } from "../types/enterprise-request-with-relations";

/** Length of a `YYYY-MM-DD` date in an ISO timestamp. */
const ISO_DATE_LENGTH = 10;

/**
 * RNX-32: the staff view of a request. The proposal is the stored bundle version and D2/D18/D27 columns; the invoice is
 * read as stored (its rate and amounts were frozen at approval and are never recomputed).
 */
export function toEnterpriseRequestDetail(request: EnterpriseRequestWithRelations): EnterpriseRequestDetail {
  const { companyProfile: p, proposedBundleVersion: version, invoice } = request;
  return {
    id: request.id,
    userId: request.userId,
    status: request.status,
    createdAt: request.createdAt,
    rejectReason: request.rejectReason,
    decidedByAdminId: request.decidedByAdminId,
    decidedAt: request.decidedAt,
    profile: {
      companyName: p.companyName,
      industry: p.industry,
      sizeBand: p.sizeBand,
      country: p.country,
      timezone: p.timezone,
      toolsUsed: p.toolsUsed,
      expectedSeats: p.expectedSeats,
      useCases: p.useCases,
      contactName: p.contactName,
      workEmail: p.workEmail,
      phone: p.phone,
      startTiming: p.startTiming,
      legalName: p.legalName,
      taxId: p.taxId,
      billingAddress: p.billingAddress,
    },
    proposal: version && {
      bundleVersionId: version.id,
      bundleName: version.bundle.name,
      versionNumber: version.versionNumber,
      monthlyPriceUsdCents: version.monthlyPriceUsdCents,
      capPolicy: request.capPolicy,
      topUpRoles: request.topUpRoles,
      graceDays: request.graceDays,
    },
    invoice: invoice && {
      id: invoice.id,
      amountUsdCents: invoice.amountUsdCents,
      exchangeRate: invoice.exchangeRate.toFixed(),
      exchangeRateDate: invoice.exchangeRateDate.toISOString().slice(0, ISO_DATE_LENGTH),
      exchangeRateSource: invoice.exchangeRateSource,
      amountRupiah: invoice.amountRupiah,
      dueAt: invoice.dueAt,
      createdAt: invoice.createdAt,
    },
  };
}
