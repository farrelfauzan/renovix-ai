import { readDokuConfig } from "./read-doku-config";

// RNX-401, AC7: the DOKU variables are validated at boot; an error names the variable, never its value. Made-up values only.
const TEST_SECRET = "test-doku-secret-key-not-real";
const VALID_ENV = {
  DOKU_CLIENT_ID: "MCH-test-client",
  DOKU_SECRET_KEY: TEST_SECRET,
  DOKU_BASE_URL: "https://api-sandbox.doku.com",
  DOKU_RETURN_BASE_URL: "https://chat.renovix.id",
  DOKU_PAYMENT_METHOD_TYPES: "VIRTUAL_ACCOUNT_BCA,QRIS, EMONEY_SHOPEE_PAY",
} as const;

describe("readDokuConfig (RNX-401)", () => {
  it("reads every variable; the notification path defaults to /api/v1/webhooks/payments; trailing slashes are dropped", () => {
    const actual = readDokuConfig({ ...VALID_ENV, DOKU_BASE_URL: "https://api.doku.com/", DOKU_RETURN_BASE_URL: "https://chat.renovix.id/" });

    expect(actual).toEqual({
      clientId: "MCH-test-client",
      secretKey: TEST_SECRET,
      baseUrl: "https://api.doku.com",
      returnBaseUrl: "https://chat.renovix.id",
      paymentMethodTypes: ["VIRTUAL_ACCOUNT_BCA", "QRIS", "EMONEY_SHOPEE_PAY"],
      notificationPath: "/api/v1/webhooks/payments",
    });
  });

  it("DOKU_NOTIFICATION_PATH overrides the signed notification path; empty means the default", () => {
    expect(readDokuConfig({ ...VALID_ENV, DOKU_NOTIFICATION_PATH: "/webhooks/payments" }).notificationPath).toBe("/webhooks/payments");
    expect(readDokuConfig({ ...VALID_ENV, DOKU_NOTIFICATION_PATH: "" }).notificationPath).toBe("/api/v1/webhooks/payments");
  });

  it.each(["DOKU_CLIENT_ID", "DOKU_SECRET_KEY", "DOKU_BASE_URL", "DOKU_RETURN_BASE_URL", "DOKU_PAYMENT_METHOD_TYPES"])("AC7: %s unset or blank: refuses, naming the variable", (name) => {
    expect(() => readDokuConfig({ ...VALID_ENV, [name]: undefined })).toThrow(`${name} is required and is not set when PAYMENT_PROVIDER=doku`);
    expect(() => readDokuConfig({ ...VALID_ENV, [name]: "   " })).toThrow(`${name} is`);
  });

  it.each([
    ["DOKU_BASE_URL", "http://api.doku.com"],
    ["DOKU_BASE_URL", "https://api.doku.com.attacker.test"],
    ["DOKU_BASE_URL", "https://169.254.169.254"],
    ["DOKU_RETURN_BASE_URL", "http://chat.renovix.id"],
    ["DOKU_RETURN_BASE_URL", "https://chat.renovix.id/billing?x=1"],
    ["DOKU_RETURN_BASE_URL", "not a url"],
    ["DOKU_PAYMENT_METHOD_TYPES", "QRIS,,EMONEY_OVO"],
    ["DOKU_PAYMENT_METHOD_TYPES", "QRIS;rm -rf"],
    ["DOKU_NOTIFICATION_PATH", "webhooks/payments"],
    ["DOKU_NOTIFICATION_PATH", "/webhooks/payments?x=1"],
  ])("%s = %j: refuses as not valid, naming the variable and not the value", (name, value) => {
    const actual = () => readDokuConfig({ ...VALID_ENV, [name]: value });

    expect(actual).toThrow(`${name} is not valid (see .env.example) when PAYMENT_PROVIDER=doku`);
    expect(actual).not.toThrow(value);
  });

  it("AC7: the secret's value never appears in an error (another variable invalid)", () => {
    expect(() => readDokuConfig({ ...VALID_ENV, DOKU_CLIENT_ID: undefined })).not.toThrow(TEST_SECRET);
  });
});
