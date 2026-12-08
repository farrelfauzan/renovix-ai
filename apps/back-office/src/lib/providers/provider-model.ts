/**
 * A model of a provider as GET /api/v1/admin/providers/:id/models returns it (RX-177, RNX-179, apps/api
 * ProviderModelView); prices in USD per token as decimal strings. Only the fields this screen reads (D486).
 */
export type ProviderModel = {
  readonly id: string;
  readonly slug: string;
  readonly modelName: string;
  readonly tier: string;
  readonly inputPrice: string;
  readonly outputPrice: string;
  readonly cachedInputPrice: string | null;
  readonly active: boolean;
  /** The ids of the model's fallback models (on any provider), in order. */
  readonly fallbackModelIds: readonly string[];
};
