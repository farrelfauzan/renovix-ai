import { SOFT_DELETE_RETENTION_DAYS } from "../../../common/config/soft-delete-retention-days";

const MILLISECONDS_PER_DAY = 86_400_000;

/**
 * RNX-127: the latest `deletedAt` a row may have to be purged at `now`: `now` minus the retention window (decision 23). A
 * row is due exactly when its `purgeAt` (RNX-126's `withPurgeAt`, `deletedAt` plus the window) is at or before `now`.
 */
export function purgeCutoff(now: Date): Date {
  return new Date(now.getTime() - SOFT_DELETE_RETENTION_DAYS * MILLISECONDS_PER_DAY);
}
