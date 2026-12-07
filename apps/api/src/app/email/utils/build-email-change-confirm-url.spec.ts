import { buildEmailChangeConfirmUrl } from "./build-email-change-confirm-url";

describe("RNX-345: buildEmailChangeConfirmUrl", () => {
  it("links to the chat's confirm page on APP_BASE_URL with the token", () => {
    const inputToken = "made-up.token.value";

    const actual = buildEmailChangeConfirmUrl({ token: inputToken, appBaseUrl: "http://localhost:4300" });

    expect(actual).toBe("http://localhost:4300/settings/confirm-email?token=made-up.token.value");
  });

  it("links to https://chat.renovix.id when APP_BASE_URL is not set, and encodes the token", () => {
    const inputToken = "made up&token";

    const actual = buildEmailChangeConfirmUrl({ token: inputToken });

    expect(actual).toBe("https://chat.renovix.id/settings/confirm-email?token=made%20up%26token");
  });
});
