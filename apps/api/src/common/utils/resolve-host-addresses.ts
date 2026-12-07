import { lookup } from "node:dns/promises";

/** RNX-445: the real `HostResolver`: every address the system resolver returns for the host. */
export async function resolveHostAddresses(hostname: string): Promise<readonly string[]> {
  const records = await lookup(hostname, { all: true });
  return records.map((record) => record.address);
}
