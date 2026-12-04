import type { PurgeModelCount } from "../types/purge-model-count";

/** RNX-127: the one log line of a purge run: per model, the rows purged, skipped and failed. Counts and model names only. */
export function formatPurgeLogLine(counts: readonly PurgeModelCount[]): string {
  const parts = counts.map((count) => `${count.model} purged=${count.purged} skipped=${count.skipped} failed=${count.failed}`);
  return `Soft-delete purge run: ${parts.join(", ")}`;
}
