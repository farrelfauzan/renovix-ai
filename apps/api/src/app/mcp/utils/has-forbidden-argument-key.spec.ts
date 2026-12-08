import { hasForbiddenArgumentKey } from "./has-forbidden-argument-key";

describe("hasForbiddenArgumentKey (RNX-462)", () => {
  it.each([
    ["a parsed __proto__ key", JSON.parse('{"a":1,"__proto__":{"x":1}}')],
    ["a top-level constructor key", { constructor: 1 }],
    ["a nested prototype key", { a: { b: { prototype: {} } } }],
    ["a key inside an array element", { a: [1, [{ c: { constructor: {} } }]] }],
  ])("returns true for %s", (_label, inputArgs) => {
    expect(hasForbiddenArgumentKey(inputArgs)).toBe(true);
  });

  it("returns true for arguments nested deeper than the cap, and does not overflow the stack", () => {
    let inputArgs: Record<string, unknown> = {};
    for (let i = 0; i < 100_000; i++) inputArgs = { n: inputArgs };
    expect(hasForbiddenArgumentKey(inputArgs)).toBe(true);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", "__proto__"],
    ["plain arguments", { to: ["a@b.c"], subject: "constructor", n: 1, deep: { list: ["__proto__", null, 3] } }],
    ["nested empty objects", { a: {} }],
  ])("returns false for %s", (_label, inputArgs) => {
    expect(hasForbiddenArgumentKey(inputArgs)).toBe(false);
  });
});
