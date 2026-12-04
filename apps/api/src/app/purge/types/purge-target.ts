import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import type { PurgeOutcome } from "./purge-outcome";

/** RNX-127: one soft-deletable model the purge erases: how to list its due rows and how to erase one of them. */
export interface PurgeTarget {
  /** The Prisma model name, as written in the run's log line. */
  readonly model: string;
  /** The ids of one page of the model's due rows (a plain read; each row is checked again under its lock). */
  readonly listDueIds: (page: PurgePage) => Promise<{ id: string }[]>;
  /**
   * D490: deletes the row's stored files before its row transaction, outside any transaction, if the row is still due and
   * would be purged; throws when a file could not be deleted, and the row is then left for the next run.
   */
  readonly deleteFiles?: (id: string, cutoff: Date) => Promise<void>;
  /** Erases the row with this id in `tx` if it is still due and free, with its children; says what it did. */
  readonly purgeRow: (id: string, cutoff: Date, tx: DbTransaction) => Promise<PurgeOutcome>;
}
