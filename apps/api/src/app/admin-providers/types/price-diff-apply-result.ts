/** The response of POST /admin/models/price-diff/apply (RNX-431): how many models got their new prices. */
export type PriceDiffApplyResult = {
  readonly applied: number;
};
