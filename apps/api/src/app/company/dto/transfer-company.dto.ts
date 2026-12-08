import { z } from "zod";

/** RNX-56: POST /companies/me/transfer: the member who becomes the company's owner. */
export const TransferCompanySchema = z.strictObject({
  toUserId: z.uuid(),
});

export type TransferCompanyDto = z.infer<typeof TransferCompanySchema>;
