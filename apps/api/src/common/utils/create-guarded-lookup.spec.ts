import type { LookupAddress } from "node:dns";
import type { HostResolver } from "../types/host-resolver";
import { OUTBOUND_ADDRESS_REFUSED } from "../config/outbound-address-refused";
import { createGuardedLookup } from "./create-guarded-lookup";

// RNX-445: the connect-time lookup refuses unless EVERY address the host resolves to is public, so a host that mixes a
// public and an internal address (one record pointing at the task-role endpoint) never gets a connection.

type LookupResult = { readonly error: NodeJS.ErrnoException | null; readonly addresses: readonly LookupAddress[] };

/** Runs the guarded lookup for `hostname` with `options` and collects what it calls back with. */
const runLookup = (resolveHost: HostResolver, hostname: string, options: { all?: boolean; family?: number } = { all: true }): Promise<LookupResult> =>
  new Promise((resolve) => {
    createGuardedLookup(resolveHost)(hostname, options, (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => {
      const addresses = Array.isArray(address) ? address : address ? [{ address, family: family ?? 4 }] : [];
      resolve({ error, addresses });
    });
  });

describe("createGuardedLookup (RNX-445)", () => {
  const savedFlag = process.env.ALLOW_PRIVATE_PROVIDER_URLS;
  beforeEach(() => {
    delete process.env.ALLOW_PRIVATE_PROVIDER_URLS;
  });
  afterAll(() => {
    if (savedFlag === undefined) delete process.env.ALLOW_PRIVATE_PROVIDER_URLS;
    else process.env.ALLOW_PRIVATE_PROVIDER_URLS = savedFlag;
  });

  it.each([
    ["a public and a link-local address", ["104.18.2.115", "169.254.170.2"]],
    ["a link-local and a public address", ["169.254.170.2", "104.18.2.115"]],
    ["a public IPv6 and a loopback address", ["2606:4700:4700::1111", "127.0.0.1"]],
  ])("refuses a host that resolves to %s (every address must be public)", async (_case, inputAddresses) => {
    const resolveHost: HostResolver = async () => inputAddresses;

    const actual = await runLookup(resolveHost, "mixed.example");

    expect(actual.error?.code).toBe(OUTBOUND_ADDRESS_REFUSED);
    expect(actual.addresses).toEqual([]);
  });

  it("refuses a host that does not resolve", async () => {
    const resolveHost: HostResolver = async () => [];

    const actual = await runLookup(resolveHost, "nothing.example");

    expect(actual.error?.code).toBe(OUTBOUND_ADDRESS_REFUSED);
  });

  it("passes a host whose every address is public, with each address's family", async () => {
    const resolveHost: HostResolver = async () => ["104.18.2.115", "2606:4700:4700::1111"];

    const actual = await runLookup(resolveHost, "public.example");

    expect(actual.error).toBeNull();
    expect(actual.addresses).toEqual([
      { address: "104.18.2.115", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]);
  });
});
