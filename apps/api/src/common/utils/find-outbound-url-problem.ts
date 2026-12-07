import type { HostResolver } from "../types/host-resolver";
import type { OutboundUrlSettings } from "../types/outbound-url-settings";
import { findOutboundUrlFormatProblem } from "./find-outbound-url-format-problem";
import { isPublicIpAddress } from "./is-public-ip-address";

/** The input of `findOutboundUrlProblem`. */
type OutboundUrlCheck = {
  readonly url: string;
  readonly settings: OutboundUrlSettings;
  readonly resolveHost: HostResolver;
};

/**
 * RNX-445, the one outbound URL guard (SSRF): the message of the first rule the URL breaks, or null when it may be
 * called. Runs the format checks, then resolves the host and refuses it unless every address it resolves to is public;
 * a host that does not resolve is refused too. `settings.allowPrivate` (development and test only) skips the address
 * checks. The check holds for the moment it runs: a host can later resolve elsewhere, so a caller that sends secrets
 * should also check at call time.
 */
export async function findOutboundUrlProblem({ url, settings, resolveHost }: OutboundUrlCheck): Promise<string | null> {
  const formatProblem = findOutboundUrlFormatProblem(url, settings);
  if (formatProblem || settings.allowPrivate) return formatProblem;
  const addresses = await resolveHost(new URL(url).hostname).catch((): readonly string[] => []);
  if (addresses.length === 0) return "host name does not resolve";
  return addresses.every(isPublicIpAddress) ? null : "must not point at a private or reserved address";
}
