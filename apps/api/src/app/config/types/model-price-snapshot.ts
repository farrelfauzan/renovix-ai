import type { ModelPrices } from "./model-prices";

/**
 * One model's prices at a point of an admin price-diff decision (RNX-431): the new prices of a pending diff the decision
 * took over, or the model's current prices read under a row lock just before they are replaced.
 */
export interface ModelPriceSnapshot {
  readonly modelId: string;
  readonly slug: string;
  readonly prices: ModelPrices;
}
