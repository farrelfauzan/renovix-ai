import { z } from "zod";

/** RNX-56: PUT /companies/me/second-admin: the member who becomes the company's second admin. */
export const SetSecondAdminSchema = z.strictObject({
  userId: z.uuid(),
});

export type SetSecondAdminDto = z.infer<typeof SetSecondAdminSchema>;
