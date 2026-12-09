/** RNX-32: the Enterprise bundle version a proposal names, with its monthly USD price (set: an unpriced one is refused). */
export type PricedBundleVersion = {
  readonly id: string;
  readonly monthlyPriceUsdCents: number;
};
