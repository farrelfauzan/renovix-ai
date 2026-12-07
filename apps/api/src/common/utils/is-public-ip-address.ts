import { BlockList, isIP } from "node:net";

/** Ranges that are not the public internet: private, loopback, link-local, unique-local, reserved, multicast, documentation, and the IPv6 forms that embed an IPv4 address. */
const NON_PUBLIC_RANGES: readonly (readonly [string, number, "ipv4" | "ipv6"])[] = [
  ["0.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 24, "ipv4"],
  ["192.0.2.0", 24, "ipv4"],
  ["192.88.99.0", 24, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"],
  ["198.51.100.0", 24, "ipv4"],
  ["203.0.113.0", 24, "ipv4"],
  ["224.0.0.0", 4, "ipv4"],
  ["240.0.0.0", 4, "ipv4"],
  ["::", 128, "ipv6"],
  ["::1", 128, "ipv6"],
  ["::", 96, "ipv6"],
  ["64:ff9b::", 96, "ipv6"],
  ["64:ff9b:1::", 48, "ipv6"],
  ["100::", 64, "ipv6"],
  ["2001::", 32, "ipv6"],
  ["2001:db8::", 32, "ipv6"],
  ["2002::", 16, "ipv6"],
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["fec0::", 10, "ipv6"],
  ["ff00::", 8, "ipv6"],
];

const nonPublicRanges = new BlockList();
NON_PUBLIC_RANGES.forEach(([network, prefix, family]) => nonPublicRanges.addSubnet(network, prefix, family));
/** IPv4-mapped IPv6 (::ffff:a.b.c.d, any spelling) is refused whole: a block list matches IPv4 addresses against it, so it is only checked for IPv6 input. */
const ipv4MappedRange = new BlockList();
ipv4MappedRange.addSubnet("::ffff:0:0", 96, "ipv6");

/**
 * RNX-445: true only for an IPv4 or IPv6 address of the public internet. Anything else (private, loopback,
 * link-local, unique-local, 0.0.0.0/8, IPv4-mapped IPv6, reserved ranges) and anything that is not an IP address is false.
 */
export function isPublicIpAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  if (version === 6 && ipv4MappedRange.check(address, "ipv6")) return false;
  return !nonPublicRanges.check(address, version === 4 ? "ipv4" : "ipv6");
}
