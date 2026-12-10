import type { AdminIdentity } from "../../admin-auth/types/admin-identity";

/** RNX-32: an admin's rejection of an Enterprise request, with the reason stored on it. */
export type RejectEnterpriseRequestInput = {
  readonly id: string;
  readonly admin: AdminIdentity;
  readonly reason: string;
};
