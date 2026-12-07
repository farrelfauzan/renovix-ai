import type { ListedPriceDiff } from "../../config/types/listed-price-diff";

/** Who decides the pending price diffs and why (RNX-431); the reason is stored on each diff as well as on the audit row. */
export type PriceDiffDecision = {
  readonly adminId: string;
  readonly reason: string;
  /** The pending diffs the admin was shown; only these are decided, and only if none changed since. */
  readonly diffs: readonly ListedPriceDiff[];
};
