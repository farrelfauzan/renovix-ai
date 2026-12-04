import { isMissingObjectError } from "./is-missing-object-error";

describe("RNX-127: isMissingObjectError", () => {
  const named = (name: string): Error => Object.assign(new Error("knowledge/user/kb/file.md"), { name });

  it.each([
    { input: named("NoSuchKey"), expected: true },
    { input: named("NotFound"), expected: true },
    { input: named("AccessDenied"), expected: false },
    { input: new Error("NoSuchKey"), expected: false },
    { input: "NoSuchKey", expected: false },
  ])("$input -> $expected", ({ input, expected }) => {
    const actual = isMissingObjectError(input);

    expect(actual).toBe(expected);
  });
});
