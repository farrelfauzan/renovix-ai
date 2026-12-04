import { PURGE_CHILD_BATCH_SIZE } from "../config/purge-child-batch-size";

/**
 * RNX-127: calls `deleteBatch` with PURGE_CHILD_BATCH_SIZE until one call deletes fewer rows than that, and returns the
 * rows deleted. The caller holds the parent row's lock (FOR UPDATE), so no new child can be inserted meanwhile (an insert
 * waits for FOR KEY SHARE on the parent) and the loop ends.
 */
export async function deleteInBatches(deleteBatch: (limit: number) => Promise<number>): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await deleteBatch(PURGE_CHILD_BATCH_SIZE);
    total += deleted;
    if (deleted < PURGE_CHILD_BATCH_SIZE) return total;
  }
}
