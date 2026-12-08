import type { CatalogModel } from "./catalog-model";
import type { ProvidersApi } from "./providers-api";

/** Every model of every provider with its provider's name (RNX-179: a fallback may be on another provider). */
export async function loadModelCatalog(api: ProvidersApi): Promise<CatalogModel[]> {
  const providers = await api.listProviders();
  const lists = await Promise.all(providers.map(async (provider) => (await api.listModels(provider.id)).map(({ id, modelName, tier }) => ({ id, modelName, tier, providerName: provider.name }))));
  return lists.flat();
}
