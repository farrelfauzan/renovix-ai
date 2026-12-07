import { isIP } from "node:net";
import type { OutboundUrlSettings } from "../types/outbound-url-settings";

/**
 * RNX-445: the checks of an outbound URL that need no DNS, as the message of the first one it fails (null when it
 * passes): a valid URL, https in production (http or https otherwise), no query string and no fragment (a `?` would
 * defeat the path a caller appends), and no IP literal unless `allowPrivate`. The URL parser has already turned
 * decimal, octal and hex forms of an address (`http://2130706433`) into dotted form, so they are IP literals too.
 */
export function findOutboundUrlFormatProblem(value: string, settings: OutboundUrlSettings): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "must be a URL";
  }
  if (value.includes("?") || value.includes("#")) return "must not contain a query string or a fragment";
  const allowedProtocols = settings.isProduction ? ["https:"] : ["https:", "http:"];
  if (!allowedProtocols.includes(url.protocol)) return settings.isProduction ? "must use https" : "must use http or https";
  if (settings.allowPrivate) return null;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname) !== 0) return "must use a host name, not an IP address";
  return null;
}
