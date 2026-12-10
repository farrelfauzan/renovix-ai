import type { AdminIdentity } from "../../admin-auth/types/admin-identity";

/** RNX-465: an admin's "Mark as paid" of a request's first invoice, with the proof, reason and seat limit, and the HTTP request id for its audit row. */
export type MarkEnterpriseInvoicePaidInput = {
  readonly id: string;
  readonly admin: AdminIdentity;
  readonly proofReference: string;
  readonly reason: string;
  readonly seatLimit: number;
  readonly auditRequestId: string;
};
