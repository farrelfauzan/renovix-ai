import { z } from "zod";
import { DokuAmountDto } from "./doku-amount.dto";

/**
 * The fields the adapter reads from a DOKU HTTP notification (RNX-401, DOKU's non-SNAP notification sample): the
 * invoice number (our order id), the amount and `transaction.status`. Read only after the signature is verified;
 * what it reports only starts a status check.
 */
export const DokuNotificationBodyDto = z.object({
  order: z.object({ invoice_number: z.string().min(1), amount: DokuAmountDto.nullish() }),
  transaction: z.object({ status: z.string().nullish() }).nullish(),
});
export type DokuNotificationBodyDto = z.infer<typeof DokuNotificationBodyDto>;
