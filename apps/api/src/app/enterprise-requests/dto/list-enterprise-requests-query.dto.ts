import { z } from "zod";

/**
 * GET /admin/enterprise-requests (RNX-32): an optional `status` filter and `page` from 1 (a page past the end is empty).
 * Any other parameter is refused.
 */
export const ListEnterpriseRequestsQueryDto = z.strictObject({
  status: z.enum(["submitted", "approved", "rejected"]).optional(),
  page: z.coerce.number().int().positive().default(1),
});
export type ListEnterpriseRequestsQueryDto = z.infer<typeof ListEnterpriseRequestsQueryDto>;
