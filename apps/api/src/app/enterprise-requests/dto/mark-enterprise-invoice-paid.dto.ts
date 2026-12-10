import { z } from "zod";
import { AuditReasonDto } from "../../admin-auth/dto/audit-reason.dto";

/** Longest bank transfer reference staff may enter as proof of payment. */
const MAX_PROOF_REFERENCE_LENGTH = 200;

/**
 * POST /admin/enterprise-requests/:id/mark-paid (RNX-465, D596, D617, D624): the bank transfer reference as proof (1 to
 * 200 characters after trimming), the admin's reason, and the seat limit from the signed proposal (a positive int32;
 * the service refuses one above the seatCeiling setting, or any when the setting is not set). The profile's
 * expectedSeats is never used.
 */
export const MarkEnterpriseInvoicePaidDto = z.strictObject({
  proofReference: z.string().trim().min(1).max(MAX_PROOF_REFERENCE_LENGTH),
  reason: AuditReasonDto,
  seatLimit: z.int32().positive(),
});
export type MarkEnterpriseInvoicePaidDto = z.infer<typeof MarkEnterpriseInvoicePaidDto>;
