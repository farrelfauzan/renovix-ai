/**
 * RNX-127: what the purge did with one due row. "notClaimed": the row was gone, restored, no longer due, or held by
 * another transaction (another API instance purging it, or a restore in progress), so this run left it and counts nothing.
 */
export type PurgeOutcome = "purged" | "skipped" | "failed" | "notClaimed";
