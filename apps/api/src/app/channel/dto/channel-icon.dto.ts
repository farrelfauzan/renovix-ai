import { z } from "zod";
import { CHANNEL_ICON_KEY_ROOT } from "../config/channel-icon-key-root";

const MAX_ICON_LENGTH = 500;
const MAX_TEXT_ICON_LENGTH = 32;
const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** True for a value the chat app sends: empty (clear), a short text such as an emoji, or an uploaded icon key. */
function isAllowedIconForm(icon: string): boolean {
  if (icon === "") return true;
  if (URI_SCHEME.test(icon)) return false;
  if (!icon.includes("/")) return icon.length <= MAX_TEXT_ICON_LENGTH;
  return icon.startsWith(CHANNEL_ICON_KEY_ROOT) && !icon.includes("..");
}

/**
 * A channel icon (RNX-396): empty, a short text with no `/` (an emoji), or a `channels/…` key with no `..`. No URL or
 * other URI scheme. Whether the key is under the caller's own prefix is checked in ChannelService (it needs the caller).
 * The extension is not checked (D504): the upload routes limit the file type.
 */
export const ChannelIconSchema = z
  .string()
  .max(MAX_ICON_LENGTH)
  .refine(isAllowedIconForm, { message: "Icon must be an emoji, short text or an uploaded channel icon" });
