import type { ModelPrices } from "../types/model-prices";

/** True when two price sets are equal to the last digit (a null cached-input price equals only null) (RNX-431, D587). */
export function areSamePrices(left: ModelPrices, right: ModelPrices): boolean {
  return (
    left.inputPrice.equals(right.inputPrice) &&
    left.outputPrice.equals(right.outputPrice) &&
    (left.cachedInputPrice?.toFixed() ?? null) === (right.cachedInputPrice?.toFixed() ?? null)
  );
}
