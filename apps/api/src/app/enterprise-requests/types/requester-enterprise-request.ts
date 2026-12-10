import type { EnterpriseRequestDetail } from "./enterprise-request-detail";

/**
 * RNX-471: a requester's own Enterprise request: its status, the proposal and the first invoice with its bank-transfer
 * details and paid status. No profile, no admin ids, no proof reference and no reject reason (staff only, D627).
 */
export type RequesterEnterpriseRequest = Pick<EnterpriseRequestDetail, "id" | "status" | "createdAt" | "proposal"> & {
  readonly invoice: Omit<NonNullable<EnterpriseRequestDetail["invoice"]>, "paidByAdminId" | "proofReference"> | null;
};
