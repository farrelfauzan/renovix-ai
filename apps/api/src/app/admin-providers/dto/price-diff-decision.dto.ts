import { z } from "zod";
import { AuditReasonDto } from "../../admin-auth/dto/audit-reason.dto";

/** The most diffs one decision can name: one per model, far above the catalog's size. */
const MAX_LISTED_DIFFS = 1000;

/**
 * The body of POST /admin/models/price-diff/apply and /dismiss (RNX-431): the required reason, and the pending diffs
 * the admin was shown, each by its id and the `updatedAt` the list returned. Only those rows are decided, and only if
 * none changed since; a job run between the list and the decision makes the API answer 409 instead of deciding a
 * price nobody saw.
 */
export const PriceDiffDecisionDto = z.object({
  reason: AuditReasonDto,
  diffs: z
    .array(z.object({ id: z.string().min(1), updatedAt: z.coerce.date() }))
    .min(1)
    .max(MAX_LISTED_DIFFS)
    .refine((diffs) => new Set(diffs.map((diff) => diff.id)).size === diffs.length, { message: "Each diff may be listed once" }),
});
export type PriceDiffDecisionDto = z.infer<typeof PriceDiffDecisionDto>;
