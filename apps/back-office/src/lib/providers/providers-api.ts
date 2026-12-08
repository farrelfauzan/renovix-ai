import type { ApiClient } from "@/lib/api/api-client";
import { sendAdminRequest } from "@/lib/api/send-admin-request";
import type { KeyRotationInput } from "./key-rotation-input";
import type { ListedPriceDiff } from "./listed-price-diff";
import type { ModelChanges } from "./model-changes";
import type { NewProviderInput } from "./new-provider-input";
import type { PriceDiff } from "./price-diff";
import type { PriceDiffAction } from "./price-diff-action";
import type { Provider } from "./provider";
import type { ProviderModel } from "./provider-model";
import type { ProviderTestOutcome } from "./provider-test-outcome";

/**
 * The provider, model and price diff routes (RX-177, RNX-179, RNX-431, RNX-102a). Reads need providers:read or
 * models:read, writes providers:write or models:write; every write but the test sends its reason (audited). Each
 * throws SignedOutError when the session is over, ReauthRequiredError when the write needs a fresh re-authentication
 * (provider create, update and activate; price diff apply and dismiss), and a RefusedError with the API's message and
 * status otherwise (e.g. 409).
 */
export type ProvidersApi = {
  readonly listProviders: () => Promise<readonly Provider[]>;
  readonly getProvider: (id: string) => Promise<Provider>;
  /** Creates an inactive provider; the key is never shown again. */
  readonly createProvider: (input: NewProviderInput, reason: string) => Promise<void>;
  /** Replaces the key (and the base URL when given); the provider becomes inactive and untested. */
  readonly rotateKey: (id: string, input: KeyRotationInput, reason: string) => Promise<void>;
  /** Sends one minimal request with the model `slug` and stores the result (no reason, no re-authentication). */
  readonly testProvider: (id: string, slug: string) => Promise<ProviderTestOutcome>;
  readonly activateProvider: (id: string, reason: string) => Promise<void>;
  /** Sets the provider inactive: its traffic goes to each model's fallbacks. */
  readonly pauseProvider: (id: string, reason: string) => Promise<void>;
  readonly listModels: (providerId: string) => Promise<readonly ProviderModel[]>;
  readonly updateModel: (providerId: string, modelId: string, changes: ModelChanges, reason: string) => Promise<void>;
  readonly listPriceDiffs: () => Promise<readonly PriceDiff[]>;
  /** Applies or dismisses exactly the listed diffs; 409 when any changed since it was listed. */
  readonly decidePriceDiffs: (action: PriceDiffAction, diffs: readonly ListedPriceDiff[], reason: string) => Promise<void>;
};

/** The provider routes on the session client (cookies, shared refresh). */
export function createProvidersApi(client: ApiClient): ProvidersApi {
  const providerPath = (id: string): string => `/providers/${encodeURIComponent(id)}`;
  const modelsPath = (providerId: string): string => `${providerPath(providerId)}/models`;
  const write = async (path: string, method: string, body: unknown): Promise<void> => {
    await sendAdminRequest(client, path, method, body);
  };
  return {
    listProviders: async () => (await sendAdminRequest(client, "/providers")).json(),
    getProvider: async (id) => (await sendAdminRequest(client, providerPath(id))).json(),
    createProvider: (input, reason) => write("/providers", "POST", { ...input, reason }),
    rotateKey: (id, input, reason) => write(providerPath(id), "PATCH", { ...input, reason }),
    testProvider: async (id, slug) => (await sendAdminRequest(client, `${providerPath(id)}/test`, "POST", { slug })).json(),
    activateProvider: (id, reason) => write(`${providerPath(id)}/activate`, "POST", { reason }),
    pauseProvider: (id, reason) => write(providerPath(id), "PATCH", { status: "inactive", reason }),
    listModels: async (providerId) => (await sendAdminRequest(client, modelsPath(providerId))).json(),
    updateModel: (providerId, modelId, changes, reason) => write(`${modelsPath(providerId)}/${encodeURIComponent(modelId)}`, "PATCH", { ...changes, reason }),
    listPriceDiffs: async () => (await sendAdminRequest(client, "/models/price-diff")).json(),
    decidePriceDiffs: (action, diffs, reason) => write(`/models/price-diff/${action}`, "POST", { reason, diffs }),
  };
}
