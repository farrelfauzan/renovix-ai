import type { Decimal } from "@prisma/client/runtime/client";
import type { ModelPrices } from "../types/model-prices";

/** The changed prices of one price-refresh check: null where the provider's price did not move. */
type ChangedPrices = {
  readonly input: Decimal | null;
  readonly output: Decimal | null;
  readonly cachedPrice: Decimal | null;
};

/** The prices the provider lists now (RNX-431, D587): each changed price, or the stored one where it did not change. */
export function toListedNewPrices(stored: ModelPrices, changes: ChangedPrices): ModelPrices {
  return {
    inputPrice: changes.input ?? stored.inputPrice,
    outputPrice: changes.output ?? stored.outputPrice,
    cachedInputPrice: changes.cachedPrice ?? stored.cachedInputPrice,
  };
}
