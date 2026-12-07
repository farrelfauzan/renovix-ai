import type { ListedPriceDiff } from "./listed-price-diff";
import type { PriceDiff } from "./price-diff";

/** The pairs a decision sends (RNX-431, D587): each shown diff's id and the updatedAt the list returned, nothing else. */
export function toListedPriceDiffs(diffs: readonly PriceDiff[]): ListedPriceDiff[] {
  return diffs.map(({ id, updatedAt }) => ({ id, updatedAt }));
}
