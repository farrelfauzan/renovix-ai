import { isIP, type LookupFunction } from "node:net";
import type { HostResolver } from "../types/host-resolver";
import { isPublicIpAddress } from "./is-public-ip-address";
import { readOutboundUrlSettings } from "./read-outbound-url-settings";
import { OUTBOUND_ADDRESS_REFUSED } from "../config/outbound-address-refused";

/**
 * RNX-445: a socket `lookup` (the hook `net.connect` resolves a host name with) that resolves through `resolveHost`
 * and refuses, before any connection, unless every address is public. The address a socket then connects to is one
 * of those checked, so a name that resolved elsewhere at save time (DNS rebinding) gets no connection. With
 * `ALLOW_PRIVATE_PROVIDER_URLS` on (development and test, read on each lookup) private addresses are allowed. The
 * error carries no host name or address.
 */
export function createGuardedLookup(resolveHost: HostResolver): LookupFunction {
  return (hostname, options, callback) => {
    resolveHost(hostname).then(
      (addresses) => {
        const isAllowed = readOutboundUrlSettings().allowPrivate || (addresses.length > 0 && addresses.every(isPublicIpAddress));
        if (!isAllowed) {
          callback(Object.assign(new Error("host does not resolve to a public address"), { code: OUTBOUND_ADDRESS_REFUSED }) as NodeJS.ErrnoException, "", 4);
          return;
        }
        const wanted = options.family === 4 || options.family === "IPv4" ? 4 : options.family === 6 || options.family === "IPv6" ? 6 : undefined;
        const records = addresses.map((address) => ({ address, family: isIP(address) === 6 ? (6 as const) : (4 as const) })).filter((record) => wanted === undefined || record.family === wanted);
        if (records.length === 0) {
          callback(Object.assign(new Error("host has no address of the family asked for"), { code: "ENOTFOUND" }) as NodeJS.ErrnoException, "", 4);
          return;
        }
        if (options.all) callback(null, records);
        else callback(null, records[0].address, records[0].family);
      },
      (err: NodeJS.ErrnoException) => callback(err, "", 4),
    );
  };
}
