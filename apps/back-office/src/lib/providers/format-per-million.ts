/** Tokens in the unit the tables show prices in (USD per million tokens, as the design canvas). */
const TOKENS_PER_UNIT = 1_000_000;
const CENT_DIGITS = 2;
const SMALL_PRICE_DIGITS = 2;

/** A per-token USD price (a decimal string) as USD per million tokens, e.g. "0.000003" → "3.00"; a price below a cent keeps two significant digits. */
export function formatPerMillion(perToken: string): string {
  const perMillion = Number(perToken) * TOKENS_PER_UNIT;
  if (perMillion === 0 || perMillion >= 0.01) return perMillion.toFixed(CENT_DIGITS);
  return perMillion.toPrecision(SMALL_PRICE_DIGITS);
}
