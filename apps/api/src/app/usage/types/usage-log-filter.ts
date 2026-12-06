/** RNX-142: the filters of a user's usage list (GET /usage); a filter left out (or empty) does not narrow it. */
export interface UsageLogFilter {
  readonly model?: string;
  /** Rows created at or after this time. */
  readonly startDate?: Date;
  /** Rows created at or before this time. */
  readonly endDate?: Date;
}
