import { createHmac } from "node:crypto";
import { autoGoPayFixtures as fx } from "../../../../test/autogopay-fixtures";
import { dokuFixtures as dokuFx } from "../../../../test/doku-fixtures";
import { signDokuNotification } from "../../../../test/sign-doku-notification";
import { createPaymentProvider } from "./create-payment-provider";

// RNX-229: the factory builds each provider from its own variables. Nothing is called: building makes no request.
describe("createPaymentProvider (RNX-229)", () => {
  it("builds the fake for fake", () => {
    expect(createPaymentProvider("fake", {}).name).toBe("fake");
  });

  it("builds AutoGoPay keyed with PAYMENT_PROVIDER_API_KEY (its webhooks verify under that key)", async () => {
    const provider = createPaymentProvider("autogopay", { PAYMENT_PROVIDER_API_KEY: fx.apiKey });
    const raw = fx.webhook.rawBody;
    const signature = createHmac("sha256", fx.apiKey).update(raw).digest("hex");

    const actual = await provider.verifyWebhook({ rawBody: Buffer.from(raw), headers: { "x-signature": signature } });

    expect(provider.name).toBe("autogopay");
    expect(actual.isVerified).toBe(true);
  });

  it("builds DOKU from the DOKU_* variables (RNX-401): its notifications verify under DOKU_SECRET_KEY on the configured path", async () => {
    const raw = dokuFx.notification.rawBody;
    const env = {
      DOKU_CLIENT_ID: dokuFx.config.clientId,
      DOKU_SECRET_KEY: dokuFx.config.secretKey,
      DOKU_BASE_URL: dokuFx.config.baseUrl,
      DOKU_RETURN_BASE_URL: dokuFx.config.returnBaseUrl,
      DOKU_PAYMENT_METHOD_TYPES: dokuFx.config.paymentMethodTypes.join(","),
    };
    const provider = createPaymentProvider("doku", env);

    const actual = await provider.verifyWebhook({ rawBody: Buffer.from(raw), headers: signDokuNotification(raw) });

    expect(provider.name).toBe("doku");
    expect(actual.isVerified).toBe(true);
  });

  it("refuses DOKU with a variable missing (RNX-401)", () => {
    expect(() => createPaymentProvider("doku", {})).toThrow("DOKU_CLIENT_ID is required and is not set when PAYMENT_PROVIDER=doku");
  });
});
