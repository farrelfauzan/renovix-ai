import { z } from "zod";
import { CHANNEL_ICON_KEY_ROOT } from "../config/channel-icon-key-root";
import { buildChannelIconOwnerPrefix } from "../utils/build-channel-icon-owner-prefix";

/** RNX-396: an icon key under `channels/` must be under the caller's own `channels/<userId>/`. */
export function createOwnChannelIconSchema(userId: string): z.ZodType<{ icon?: string }> {
  const ownPrefix = buildChannelIconOwnerPrefix(userId);
  return z.object({
    icon: z
      .string()
      .optional()
      .refine((icon) => !icon?.startsWith(CHANNEL_ICON_KEY_ROOT) || icon.startsWith(ownPrefix), {
        message: "Icon must be one of your own uploaded channel icons",
      }),
  });
}
