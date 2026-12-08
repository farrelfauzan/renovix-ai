import { POOL_CREDITS_EXHAUSTED_MESSAGE } from "../config/pool-credits-exhausted-message";
import { creditsExhaustedFor } from "./credits-exhausted-for";

describe("creditsExhaustedFor (RNX-31)", () => {
  it("a user's wallet: 402 CREDITS_EXHAUSTED with the usual message", () => {
    const actual = creditsExhaustedFor({ userId: "user-1" });

    expect(actual.getStatus()).toBe(402);
    expect(actual.getResponse()).toEqual({ statusCode: 402, code: "CREDITS_EXHAUSTED", message: "Not enough credits" });
  });

  it("a company pool: the same code, with the ask-your-admin message", () => {
    const actual = creditsExhaustedFor({ companyId: "company-1" });

    expect(actual.getStatus()).toBe(402);
    expect(actual.getResponse()).toEqual({ statusCode: 402, code: "CREDITS_EXHAUSTED", message: POOL_CREDITS_EXHAUSTED_MESSAGE });
  });
});
