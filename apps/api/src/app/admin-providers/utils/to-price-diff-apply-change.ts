import type { AdminAuditChange } from "../../admin-auth/types/admin-audit-change";
import type { ModelPriceSnapshot } from "../../config/types/model-price-snapshot";
import type { ModelPrices } from "../../config/types/model-prices";

const PRICE_FIELDS: readonly (keyof ModelPrices)[] = ["inputPrice", "outputPrice", "cachedInputPrice"];

/** True when a price field differs between two snapshots (decimal-exact; null is a value). */
function isDifferent(field: keyof ModelPrices, before: ModelPrices, after: ModelPrices): boolean {
  return (before[field]?.toFixed() ?? null) !== (after[field]?.toFixed() ?? null);
}

/**
 * The audit change of a price-diff apply (RNX-431), as every admin-providers write records it (D197): the subject (the
 * models' slugs and count) and `changedFields` naming each price field that changed on any of them, never a value. The
 * old and new prices stay on the decided model_price_diffs rows, with the admin, the time and the reason.
 */
export function toPriceDiffApplyChange(current: readonly ModelPriceSnapshot[], applied: readonly ModelPriceSnapshot[]): AdminAuditChange {
  const currentById = new Map(current.map((snapshot) => [snapshot.modelId, snapshot.prices]));
  const changedFields = PRICE_FIELDS.filter((field) =>
    applied.some(({ modelId, prices }) => {
      const before = currentById.get(modelId);
      return before !== undefined && isDifferent(field, before, prices);
    }),
  );
  const subject = { models: applied.length, slugs: applied.map((snapshot) => snapshot.slug).sort().join(",") };
  return {
    before: { status: "pending", ...subject },
    after: { status: "applied", ...subject, changedFields: changedFields.join(",") },
  };
}
