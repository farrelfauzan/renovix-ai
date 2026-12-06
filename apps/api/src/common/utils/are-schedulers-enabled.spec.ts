import { areSchedulersEnabled } from "./are-schedulers-enabled";

// RNX-406: SCHEDULERS_ENABLED parsed with the env schema entry; unset or empty means true.

describe("areSchedulersEnabled", () => {
  it.each([
    ["unset", {}, true],
    ["empty", { SCHEDULERS_ENABLED: "" }, true],
    ["true", { SCHEDULERS_ENABLED: "true" }, true],
    ["false", { SCHEDULERS_ENABLED: "false" }, false],
    ["refused value (parseEnv stops start-up)", { SCHEDULERS_ENABLED: "yes" }, true],
  ])("%s", (_label, inputEnv, expectedEnabled) => {
    expect(areSchedulersEnabled(inputEnv)).toBe(expectedEnabled);
  });
});
