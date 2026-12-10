import type { EnterpriseRequestWithRelations } from "../types/enterprise-request-with-relations";
import type { RequesterEnterpriseRequest } from "../types/requester-enterprise-request";
import { toEnterpriseRequestDetail } from "./to-enterprise-request-detail";

/** RNX-471: the requester's view of their request: the staff view's status, proposal and invoice, without the staff-only fields (the reject reason is staff only, D627). */
export function toRequesterEnterpriseRequest(request: EnterpriseRequestWithRelations): RequesterEnterpriseRequest {
  const { id, status, createdAt, proposal, invoice } = toEnterpriseRequestDetail(request, false);
  return {
    id,
    status,
    createdAt,
    proposal,
    invoice: invoice && {
      id: invoice.id,
      amountUsdCents: invoice.amountUsdCents,
      exchangeRate: invoice.exchangeRate,
      exchangeRateDate: invoice.exchangeRateDate,
      exchangeRateSource: invoice.exchangeRateSource,
      amountRupiah: invoice.amountRupiah,
      dueAt: invoice.dueAt,
      createdAt: invoice.createdAt,
      paidAt: invoice.paidAt,
      bankTransfer: invoice.bankTransfer,
    },
  };
}
