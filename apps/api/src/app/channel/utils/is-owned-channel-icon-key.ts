import { buildChannelIconOwnerPrefix } from "./build-channel-icon-owner-prefix";

/**
 * RNX-395: whether `icon` is a stored key of this user's own channel icon (`channels/<userId>/…`, no `..`), so the purge
 * may delete that file. Anything else (another user's prefix, a URL, an emoji, empty) is not a file of this channel.
 */
export function isOwnedChannelIconKey(icon: string, userId: string): boolean {
  return icon.startsWith(buildChannelIconOwnerPrefix(userId)) && !icon.includes("..");
}
