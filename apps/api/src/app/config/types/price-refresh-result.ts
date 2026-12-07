/** The result of one price-refresh check (RX-21; RNX-431: it records pending diffs instead of writing prices). */
export interface PriceRefreshResult {
  /** Models whose prices the provider still reports, whether changed or not. */
  readonly checked: number;
  /** Models whose pending price diff this run created, or changed to new prices (an unchanged pending diff is not counted). */
  readonly diffsRecorded: number;
  /** Models this run wrote an alert (catalog_changes row) for: a recorded diff that moved more than the alert ratio or is above the planning cost, or an unchanged price above the planning cost. */
  readonly alerted: number;
}
