import type { ModelPrices } from "./model-prices";

/** What the price refresh records as a model's pending price diff (RNX-431). */
export interface PendingPriceDiffInput {
  readonly modelId: string;
  /** The model's stored prices when the diff is recorded. */
  readonly oldPrices: ModelPrices;
  /** The provider's prices (the stored one where the provider lists none). */
  readonly newPrices: ModelPrices;
  /** True when the change raised the price-moved or the planning-cost alert (RNX-185). */
  readonly flagged: boolean;
  /** The alert texts behind `flagged`; empty when not flagged. */
  readonly flagReasons: readonly string[];
}
