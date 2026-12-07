import type { HostResolver } from "../types/host-resolver";
import type { OutboundUrlSettings } from "../types/outbound-url-settings";
import { findOutboundUrlProblem } from "./find-outbound-url-problem";
import { readOutboundUrlSettings } from "./read-outbound-url-settings";

// RNX-445: the one outbound URL guard. No test resolves a real name: the resolver is a fake table.
const PRODUCTION: OutboundUrlSettings = { isProduction: true, allowPrivate: false };
const DEVELOPMENT: OutboundUrlSettings = { isProduction: false, allowPrivate: false };
const DEVELOPMENT_ALLOWING_PRIVATE: OutboundUrlSettings = { isProduction: false, allowPrivate: true };

const HOSTS: Record<string, readonly string[]> = {
  "openrouter.ai": ["104.18.2.115", "2606:4700::6812:273"],
  localhost: ["127.0.0.1"],
  "internal.example": ["192.168.1.1"],
  "ula.example": ["fd00::1"],
  "mapped.example": ["::ffff:10.0.0.1"],
  "mixed.example": ["104.18.2.115", "10.0.0.5"],
};
const mockResolver: HostResolver = async (hostname) => {
  const addresses = HOSTS[hostname];
  if (!addresses) throw new Error("ENOTFOUND");
  return addresses;
};
const problemOf = (url: string, settings: OutboundUrlSettings = PRODUCTION) =>
  findOutboundUrlProblem({ url, settings, resolveHost: mockResolver });

describe("findOutboundUrlProblem", () => {
  it("accepts https://openrouter.ai/api/v1 resolving to public addresses", async () => {
    expect(await problemOf("https://openrouter.ai/api/v1")).toBeNull();
  });

  it("refuses http in production", async () => {
    expect(await problemOf("http://openrouter.ai/api/v1")).toBe("must use https");
  });

  it("accepts http to a public host outside production", async () => {
    expect(await problemOf("http://openrouter.ai/api/v1", DEVELOPMENT)).toBeNull();
  });

  it.each([
    "http://169.254.170.2",
    "https://169.254.170.2/v1",
    "https://10.0.0.5/v1",
    "https://127.0.0.1/v1",
    "https://[::1]/v1",
    "https://[fd00::1]/v1",
    "https://[::ffff:10.0.0.5]/v1",
    "https://2130706433/v1",
    "https://8.8.8.8/v1",
  ])("refuses the IP literal %s", async (inputUrl) => {
    expect(await problemOf(inputUrl)).not.toBeNull();
    expect(await problemOf(inputUrl, DEVELOPMENT)).toBe("must use a host name, not an IP address");
  });

  it.each([
    ["https://localhost/v1", "localhost resolving to 127.0.0.1"],
    ["https://internal.example/v1", "a host resolving to 192.168.1.1"],
    ["https://ula.example/v1", "a host resolving to fd00::1"],
    ["https://mapped.example/v1", "a host resolving to ::ffff:10.0.0.1"],
    ["https://mixed.example/v1", "a host with one public and one private address"],
  ])("refuses %s (%s)", async (inputUrl) => {
    expect(await problemOf(inputUrl)).toBe("must not point at a private or reserved address");
  });

  it("refuses a host that does not resolve", async () => {
    expect(await problemOf("https://nowhere.example/v1")).toBe("host name does not resolve");
  });

  it.each(["https://openrouter.ai/api/v1?x=1", "https://openrouter.ai/api/v1?", "https://openrouter.ai/api/v1#frag", "https://openrouter.ai/api/v1#"])(
    "refuses a query string or fragment: %s",
    async (inputUrl) => {
      expect(await problemOf(inputUrl)).toBe("must not contain a query string or a fragment");
    },
  );

  it("refuses text that is not a URL", async () => {
    expect(await problemOf("not a url")).toBe("must be a URL");
  });

  it("refuses a protocol other than http and https", async () => {
    expect(await problemOf("ftp://openrouter.ai/v1", DEVELOPMENT)).toBe("must use http or https");
  });

  it("with the private-URL setting on, allows http://localhost and an IP literal, still refusing a query string", async () => {
    expect(await problemOf("http://localhost:9000/v1", DEVELOPMENT_ALLOWING_PRIVATE)).toBeNull();
    expect(await problemOf("http://10.0.0.5/v1", DEVELOPMENT_ALLOWING_PRIVATE)).toBeNull();
    expect(await problemOf("http://localhost:9000/v1?x=1", DEVELOPMENT_ALLOWING_PRIVATE)).not.toBeNull();
  });
});

describe("readOutboundUrlSettings", () => {
  it("honours ALLOW_PRIVATE_PROVIDER_URLS=true in development and test", () => {
    expect(readOutboundUrlSettings({ NODE_ENV: "development", ALLOW_PRIVATE_PROVIDER_URLS: "true" })).toEqual({ isProduction: false, allowPrivate: true });
    expect(readOutboundUrlSettings({ NODE_ENV: "test", ALLOW_PRIVATE_PROVIDER_URLS: "true" })).toEqual({ isProduction: false, allowPrivate: true });
  });

  it("ignores ALLOW_PRIVATE_PROVIDER_URLS in production and when NODE_ENV is unset", () => {
    expect(readOutboundUrlSettings({ NODE_ENV: "production", ALLOW_PRIVATE_PROVIDER_URLS: "true" })).toEqual({ isProduction: true, allowPrivate: false });
    expect(readOutboundUrlSettings({ ALLOW_PRIVATE_PROVIDER_URLS: "true" })).toEqual({ isProduction: true, allowPrivate: false });
  });

  it("is off when unset or false", () => {
    expect(readOutboundUrlSettings({ NODE_ENV: "development" }).allowPrivate).toBe(false);
    expect(readOutboundUrlSettings({ NODE_ENV: "development", ALLOW_PRIVATE_PROVIDER_URLS: "false" }).allowPrivate).toBe(false);
  });
});
