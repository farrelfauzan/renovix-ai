import { z } from "zod";

/**
 * POST /admin/enterprise-requests/:id/approve (RNX-32, D617 Q2): the Enterprise bundle version the proposal names.
 * Strict: the D2, D18 and D27 fields cannot be sent; they stay "not set".
 */
export const ApproveEnterpriseRequestDto = z.strictObject({
  bundleVersionId: z.uuid(),
});
export type ApproveEnterpriseRequestDto = z.infer<typeof ApproveEnterpriseRequestDto>;
