import type { PendingPriceDiffRecord } from "../../config/types/pending-price-diff-record";
import type { ModelPriceDiffView } from "../types/model-price-diff-view";

/** The response shape of a pending price diff (RNX-431); decimal prices as strings. */
export function toModelPriceDiffView(record: PendingPriceDiffRecord): ModelPriceDiffView {
  return {
    id: record.id,
    modelId: record.modelId,
    slug: record.model.slug,
    modelName: record.model.modelName,
    providerId: record.model.providerId,
    oldInputPrice: record.oldInputPrice.toFixed(),
    oldOutputPrice: record.oldOutputPrice.toFixed(),
    oldCachedInputPrice: record.oldCachedInputPrice?.toFixed() ?? null,
    newInputPrice: record.newInputPrice.toFixed(),
    newOutputPrice: record.newOutputPrice.toFixed(),
    newCachedInputPrice: record.newCachedInputPrice?.toFixed() ?? null,
    flagged: record.flagged,
    flagReasons: record.flagReasons,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
