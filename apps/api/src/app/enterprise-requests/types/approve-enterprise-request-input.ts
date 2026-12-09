import type { AdminIdentity } from "../../admin-auth/types/admin-identity";

/** RNX-32: an admin's approval of an Enterprise request with the bundle version to propose, and the HTTP request id for its audit row. */
export type ApproveEnterpriseRequestInput = {
  readonly id: string;
  readonly admin: AdminIdentity;
  readonly bundleVersionId: string;
  readonly auditRequestId: string;
};
