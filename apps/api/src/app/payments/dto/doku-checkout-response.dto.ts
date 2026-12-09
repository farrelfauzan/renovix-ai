import { z } from "zod";

/** The field the adapter reads from DOKU's Checkout answer (RNX-401): the https payment page URL, `response.payment.url`. */
export const DokuCheckoutResponseDto = z.object({
  response: z.object({
    payment: z.object({ url: z.string().startsWith("https://") }),
  }),
});
export type DokuCheckoutResponseDto = z.infer<typeof DokuCheckoutResponseDto>;
