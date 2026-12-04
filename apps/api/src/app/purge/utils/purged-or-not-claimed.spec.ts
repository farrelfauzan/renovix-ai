import { purgedOrNotClaimed } from "./purged-or-not-claimed";

describe("RNX-127: purgedOrNotClaimed", () => {
  it.each([
    { input: 1, expected: "purged" },
    { input: 0, expected: "notClaimed" },
  ])("$input row(s) deleted -> $expected", ({ input, expected }) => {
    const actual = purgedOrNotClaimed(input);

    expect(actual).toBe(expected);
  });
});
