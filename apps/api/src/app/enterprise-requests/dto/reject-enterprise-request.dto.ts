import { z } from "zod";

/** Longest reject reason. */
const MAX_REJECT_REASON_LENGTH = 1000;

/** POST /admin/enterprise-requests/:id/reject (RNX-32): why, 1 to 1000 characters after trimming; stored on the request. */
export const RejectEnterpriseRequestDto = z.strictObject({
  reason: z.string().trim().min(1).max(MAX_REJECT_REASON_LENGTH),
});
export type RejectEnterpriseRequestDto = z.infer<typeof RejectEnterpriseRequestDto>;
