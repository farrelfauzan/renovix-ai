import type { ListedPriceDiff } from "./listed-price-diff";

/** How an admin decides the pending price diffs (RNX-431): applied or dismissed, by whom and why, and which ones (as listed). */
export interface PriceDiffClaim {
  readonly status: "applied" | "dismissed";
  readonly adminId: string;
  readonly reason: string;
  readonly diffs: readonly ListedPriceDiff[];
}
