import { isIP } from "node:net";
import { Agent, buildConnector } from "undici";
import type { HostResolver } from "../types/host-resolver";
import { createGuardedLookup } from "./create-guarded-lookup";
import { OUTBOUND_ADDRESS_REFUSED } from "../config/outbound-address-refused";
import { isPublicIpAddress } from "./is-public-ip-address";
import { readOutboundUrlSettings } from "./read-outbound-url-settings";

/**
 * RNX-445: an undici `Agent` for outbound calls that carry secrets. Its connector resolves names through
 * `createGuardedLookup(resolveHost)`, and refuses an IP-literal host too (a socket never looks those up) unless it is
 * public or `ALLOW_PRIVATE_PROVIDER_URLS` is on. Holds a connection pool: build one per process
 * (`getGuardedDispatcher`), not one per request.
 */
export function createGuardedDispatcher(resolveHost: HostResolver): Agent {
  const connect = buildConnector({ lookup: createGuardedLookup(resolveHost) });
  return new Agent({
    connect: (options, callback) => {
      const literal = options.hostname.replace(/^\[|\]$/g, "");
      if (isIP(literal) !== 0 && !isPublicIpAddress(literal) && !readOutboundUrlSettings().allowPrivate) {
        callback(Object.assign(new Error("host is not a public address"), { code: OUTBOUND_ADDRESS_REFUSED }), null);
        return;
      }
      connect(options, callback);
    },
  });
}
