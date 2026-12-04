import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";

/** The advisory lock key of the purge's row transactions; any fixed text works. */
const PURGE_LOCK_KEY = "rnx127:soft-delete-purge";

/**
 * RNX-127: the purge's advisory lock, which no table owns. Each row transaction of the purge takes it first, so the
 * purges of several API instances never run at the same moment and cannot deadlock on each other's child rows.
 */
@Injectable()
export class PurgeLockRepository {
  /** Waits for the purge lock and holds it until the end of `tx`. */
  async lockPurge(tx: DbTransaction): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${PURGE_LOCK_KEY}))::text`;
  }
}
