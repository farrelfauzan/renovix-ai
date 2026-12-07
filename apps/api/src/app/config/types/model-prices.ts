import type { Decimal } from "@prisma/client/runtime/client";

/** A model's three provider prices in USD per token, as ai_models and model_price_diffs store them (RNX-431). */
export interface ModelPrices {
  readonly inputPrice: Decimal;
  readonly outputPrice: Decimal;
  /** Null when neither the provider nor the stored row has a cached-input price. */
  readonly cachedInputPrice: Decimal | null;
}
