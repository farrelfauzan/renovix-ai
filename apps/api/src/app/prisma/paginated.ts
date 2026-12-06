/** RNX-143: one page of a list and the total of the rows that match its filter (`QueryBuilder.paginate`). */
export interface Paginated<T> {
  /** The rows of the page. */
  readonly data: T;
  /** How many rows match the filter, ignoring the page. */
  readonly total: number;
  /** The page size asked for. */
  readonly limit: number;
  /** How many matching rows were skipped before the page. */
  readonly offset: number;
}
