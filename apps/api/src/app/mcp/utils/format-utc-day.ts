/** RNX-392: the UTC calendar day of `date` as `YYYY-MM-DD`, the day a web search usage key carries. */
export function formatUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
