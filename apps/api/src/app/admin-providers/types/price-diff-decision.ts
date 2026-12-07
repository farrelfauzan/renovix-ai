/** Who decides the pending price diffs and why (RNX-431); the reason is stored on each diff as well as on the audit row. */
export type PriceDiffDecision = {
  readonly adminId: string;
  readonly reason: string;
};
