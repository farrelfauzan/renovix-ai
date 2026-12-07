import { isPublicIpAddress } from "./is-public-ip-address";

// RNX-445: only addresses of the public internet pass.
describe("isPublicIpAddress", () => {
  it.each(["104.18.2.115", "8.8.8.8", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e"])("accepts the public address %s", (inputAddress) => {
    expect(isPublicIpAddress(inputAddress)).toBe(true);
  });

  it.each([
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "127.0.0.1",
    "169.254.170.2",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "fc00::1",
    "::ffff:10.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "::7f00:1",
    "64:ff9b:1::1",
    "fec0::1",
    "not-an-address",
    "",
  ])("refuses %s", (inputAddress) => {
    expect(isPublicIpAddress(inputAddress)).toBe(false);
  });
});
