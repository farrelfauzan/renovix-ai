/** The response of POST /admin/models/price-diff/dismiss (RNX-431): how many pending diffs were dismissed. */
export type PriceDiffDismissResult = {
  readonly dismissed: number;
};
