/**
 * RNX-32: what a decision writes on a submitted Enterprise request: the new status, who decided and when, and either the
 * proposed bundle version (approval) or the reason (rejection).
 */
export type EnterpriseRequestDecision = {
  readonly status: "approved" | "rejected";
  readonly decidedByAdminId: string;
  readonly decidedAt: Date;
  readonly proposedBundleVersionId?: string;
  readonly rejectReason?: string;
};
