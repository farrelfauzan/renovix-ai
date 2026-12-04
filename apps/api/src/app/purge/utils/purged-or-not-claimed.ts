import type { PurgeOutcome } from "../types/purge-outcome";

/** RNX-127: the outcome of a conditional delete of one row: "purged" when it deleted the row, else "notClaimed". */
export function purgedOrNotClaimed(rowsDeleted: number): PurgeOutcome {
  return rowsDeleted > 0 ? "purged" : "notClaimed";
}
