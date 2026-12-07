import { Decimal } from "@prisma/client/runtime/client";
import type { ModelPriceSnapshot } from "../types/model-price-snapshot";
import type { RawModelPriceRow } from "../types/raw-model-price-row";

/** A raw price row (prices as text) as a snapshot with Decimal prices (RNX-431). */
export function toModelPriceSnapshot(row: RawModelPriceRow): ModelPriceSnapshot {
  return {
    modelId: row.modelId,
    slug: row.slug,
    prices: {
      inputPrice: new Decimal(row.inputPrice),
      outputPrice: new Decimal(row.outputPrice),
      cachedInputPrice: row.cachedInputPrice === null ? null : new Decimal(row.cachedInputPrice),
    },
  };
}
