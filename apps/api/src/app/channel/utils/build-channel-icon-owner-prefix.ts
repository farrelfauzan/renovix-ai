import { CHANNEL_ICON_KEY_ROOT } from "../config/channel-icon-key-root";

/**
 * The key prefix of the icons a user uploaded through the channel upload routes (RNX-396): `channels/<userId>/`.
 * A stored icon key outside it is not that user's file.
 */
export function buildChannelIconOwnerPrefix(userId: string): string {
  return `${CHANNEL_ICON_KEY_ROOT}${userId}/`;
}
