import { hasFilledArgument } from "./has-filled-argument";

describe("RNX-452: hasFilledArgument (is a tool call's argument field set)", () => {
  it.each([
    ["an absent field", { to: ["a@example.com"] }],
    ["undefined", { attachments: undefined }],
    ["null", { attachments: null }],
    ["an empty string", { attachments: "" }],
    ["an empty array", { attachments: [] }],
    ["arguments that are not an object", "attachments"],
    ["no arguments", undefined],
  ])("is false for %s", (_label, inputArgs) => {
    expect(hasFilledArgument(inputArgs, "attachments")).toBe(false);
  });

  it.each([
    ["a list of paths", { attachments: ["/proc/1/environ"] }],
    ["a single path", { attachments: "/proc/1/environ" }],
    ["an object", { attachments: { path: "/proc/1/environ" } }],
    ["a list holding an empty string", { attachments: [""] }],
    ["a number", { attachments: 0 }],
    ["false", { attachments: false }],
  ])("is true for %s", (_label, inputArgs) => {
    expect(hasFilledArgument(inputArgs, "attachments")).toBe(true);
  });
});
