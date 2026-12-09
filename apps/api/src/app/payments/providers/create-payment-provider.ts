import type { PaymentProvider } from "../types/payment-provider";
import type { PaymentProviderName } from "../types/payment-provider-name";
import { readDokuConfig } from "../utils/read-doku-config";
import { AutoGoPayProvider } from "./autogopay.provider";
import { DokuProvider } from "./doku.provider";
import { FakePaymentProvider } from "./fake-payment.provider";
import { FetchAutoGoPayTransport } from "./fetch-autogopay.transport";
import { FetchDokuTransport } from "./fetch-doku.transport";

/**
 * The provider named by PAYMENT_PROVIDER (RNX-35). The fake signs webhooks with PAYMENT_FAKE_WEBHOOK_SECRET (local
 * development only); AutoGoPay (RNX-229) uses PAYMENT_PROVIDER_API_KEY, required at boot by resolvePaymentProviderName;
 * DOKU (RNX-401) uses the DOKU_* variables, validated by readDokuConfig (also at boot).
 */
export function createPaymentProvider(name: PaymentProviderName, env: NodeJS.ProcessEnv): PaymentProvider {
  switch (name) {
    case "fake":
      return new FakePaymentProvider({ webhookSecret: env.PAYMENT_FAKE_WEBHOOK_SECRET });
    case "autogopay": {
      const apiKey = env.PAYMENT_PROVIDER_API_KEY ?? "";
      return new AutoGoPayProvider({ apiKey, transport: new FetchAutoGoPayTransport(apiKey) });
    }
    case "doku": {
      const config = readDokuConfig(env);
      return new DokuProvider({ config, transport: new FetchDokuTransport(config.baseUrl) });
    }
  }
}
