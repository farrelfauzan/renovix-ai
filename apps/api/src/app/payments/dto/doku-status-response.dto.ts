import { z } from "zod";
import { DokuAmountDto } from "./doku-amount.dto";

/**
 * The fields the adapter reads from DOKU's status answer (RNX-401, RNX-399): `transaction.status` (the only field that
 * decides), `order.status` (read only to see a cancel with no transaction) and `order.amount` (a number here).
 * `transaction.date` is never read.
 */
export const DokuStatusResponseDto = z.object({
  order: z.object({ amount: DokuAmountDto.nullish(), status: z.string().nullish() }).nullish(),
  transaction: z.object({ status: z.string().nullish() }).nullish(),
});
export type DokuStatusResponseDto = z.infer<typeof DokuStatusResponseDto>;
