import { resolvePaymentProviderName } from "./resolve-payment-provider-name";

// RNX-35, RNX-229: PAYMENT_PROVIDER is checked at boot. Made-up environments and obviously fake keys only.
const TEST_KEY = "test-autogopay-key-not-real";

describe("resolvePaymentProviderName (RNX-35)", () => {
  it.each([
    ["unset outside production", { NODE_ENV: "development" }],
    ["unset in tests", { NODE_ENV: "test" }],
    ["fake outside production", { NODE_ENV: "development", PAYMENT_PROVIDER: "fake" }],
    ["fake in production with PAYMENTS_FORCE_OFF=true", { NODE_ENV: "production", PAYMENT_PROVIDER: "fake", PAYMENTS_FORCE_OFF: "true" }],
  ])("%s: fake", (_case, env) => {
    expect(resolvePaymentProviderName(env)).toBe("fake");
  });

  it.each([
    ["in development", { NODE_ENV: "development", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: TEST_KEY }],
    ["in tests", { NODE_ENV: "test", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: TEST_KEY }],
    ["in production", { NODE_ENV: "production", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: TEST_KEY }],
    ["in production with PAYMENTS_FORCE_OFF=true", { NODE_ENV: "production", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: TEST_KEY, PAYMENTS_FORCE_OFF: "true" }],
  ])("autogopay with its key %s: autogopay (RNX-229)", (_case, env) => {
    expect(resolvePaymentProviderName(env)).toBe("autogopay");
  });

  it.each([
    ["unset in production", { NODE_ENV: "production" }, "PAYMENT_PROVIDER must be set in production"],
    ["unknown outside production", { NODE_ENV: "development", PAYMENT_PROVIDER: "midtrans" }, 'PAYMENT_PROVIDER must be "fake", "autogopay" or "doku" (got "midtrans")'],
    ["unknown in production", { NODE_ENV: "production", PAYMENT_PROVIDER: "stripe", PAYMENTS_FORCE_OFF: "true" }, 'PAYMENT_PROVIDER must be "fake", "autogopay" or "doku" (got "stripe")'],
    ["fake in production without the force-off", { NODE_ENV: "production", PAYMENT_PROVIDER: "fake" }, "PAYMENT_PROVIDER=fake is allowed in production only with PAYMENTS_FORCE_OFF=true"],
    ["fake in production with PAYMENTS_FORCE_OFF=1", { NODE_ENV: "production", PAYMENT_PROVIDER: "fake", PAYMENTS_FORCE_OFF: "1" }, "PAYMENT_PROVIDER=fake is allowed in production only with PAYMENTS_FORCE_OFF=true"],
  ])("%s: refuses to boot", (_case, env, message) => {
    expect(() => resolvePaymentProviderName(env)).toThrow(message);
  });

  it.each([
    ["missing in production", { NODE_ENV: "production", PAYMENT_PROVIDER: "autogopay" }],
    ["missing in development", { NODE_ENV: "development", PAYMENT_PROVIDER: "autogopay" }],
    ["empty", { NODE_ENV: "production", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: "" }],
    ["blank", { NODE_ENV: "test", PAYMENT_PROVIDER: "autogopay", PAYMENT_PROVIDER_API_KEY: "   " }],
    ["missing with payments forced off", { NODE_ENV: "production", PAYMENT_PROVIDER: "autogopay", PAYMENTS_FORCE_OFF: "true" }],
  ])("autogopay with its key %s: refuses to boot, naming the variable (RNX-229)", (_case, env) => {
    expect(() => resolvePaymentProviderName(env)).toThrow("PAYMENT_PROVIDER_API_KEY is required when PAYMENT_PROVIDER=autogopay and is not set");
  });

  const DOKU_ENV = {
    PAYMENT_PROVIDER: "doku",
    DOKU_CLIENT_ID: "MCH-test-client",
    DOKU_SECRET_KEY: "test-doku-secret-key-not-real",
    DOKU_BASE_URL: "https://api-sandbox.doku.com",
    DOKU_RETURN_BASE_URL: "https://chat.renovix.id",
    DOKU_PAYMENT_METHOD_TYPES: "VIRTUAL_ACCOUNT_BCA,QRIS",
  };

  it.each([["development"], ["production"]])("doku with every DOKU variable valid in %s: doku (RNX-401)", (nodeEnv) => {
    expect(resolvePaymentProviderName({ ...DOKU_ENV, NODE_ENV: nodeEnv })).toBe("doku");
  });

  it("AC7 (RNX-401): doku with DOKU_SECRET_KEY unset refuses to boot, naming the variable and not a value", () => {
    const actual = () => resolvePaymentProviderName({ ...DOKU_ENV, NODE_ENV: "production", DOKU_SECRET_KEY: undefined });

    expect(actual).toThrow("DOKU_SECRET_KEY is required and is not set when PAYMENT_PROVIDER=doku");
    expect(actual).not.toThrow("MCH-test-client");
  });
});
