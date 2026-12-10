import type { EnterpriseRequestDetail } from "./enterprise-request-detail";

/**
 * RNX-471: a requester's own Enterprise request: its status, the reason if rejected, the proposal and the first invoice
 * with its bank-transfer details and paid status. No profile, no admin ids and no proof reference (staff only).
 */
export type RequesterEnterpriseRequest = Pick<EnterpriseRequestDetail, "id" | "status" | "createdAt" | "rejectReason" | "proposal"> & {
  readonly invoice: Omit<NonNullable<EnterpriseRequestDetail["invoice"]>, "paidByAdminId" | "proofReference"> | null;
};
