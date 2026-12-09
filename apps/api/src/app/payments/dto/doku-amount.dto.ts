import { z } from "zod";

/**
 * A DOKU amount in whole rupiah (RNX-401, RNX-399): a string on create ("10000", or "10000.00") and a number in the
 * status answer; both are read as a number. Anything else does not parse.
 */
export const DokuAmountDto = z.union([z.int().nonnegative(), z.string().regex(/^\d{1,12}(\.0+)?$/).transform(Number)]);
export type DokuAmountDto = z.infer<typeof DokuAmountDto>;
