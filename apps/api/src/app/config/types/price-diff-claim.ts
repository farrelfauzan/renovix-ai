/** How an admin decides the pending price diffs (RNX-431): applied or dismissed, by whom and why. */
export interface PriceDiffClaim {
  readonly status: "applied" | "dismissed";
  readonly adminId: string;
  readonly reason: string;
}
