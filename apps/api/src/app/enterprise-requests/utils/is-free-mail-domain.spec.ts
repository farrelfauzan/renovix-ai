import { isFreeMailDomain } from "./is-free-mail-domain";

describe("isFreeMailDomain (RNX-32)", () => {
  it.each([
    ["gmail.com", true],
    ["yahoo.co.id", true],
    ["proton.me", true],
    ["acme-logistics.test", false],
    ["mail.gmail.com", false],
  ])("%s: %s", (inputDomain, expected) => {
    expect(isFreeMailDomain(inputDomain)).toBe(expected);
  });
});
