import { readErrorMessage } from "./read-error-message";

describe("RNX-384: readErrorMessage", () => {
  it.each([
    { name: "an Error", inputError: new Error("boom"), expected: "boom" },
    { name: "a plain object with a message", inputError: { message: "plain" }, expected: "plain" },
    { name: "a thrown string", inputError: "text", expected: undefined },
    { name: "a thrown number", inputError: 42, expected: undefined },
    { name: "null", inputError: null, expected: undefined },
    { name: "undefined", inputError: undefined, expected: undefined },
    { name: "an object without a message", inputError: {}, expected: undefined },
  ])("$name", ({ inputError, expected }) => {
    const actual = readErrorMessage(inputError);

    expect(actual).toBe(expected);
  });
});
