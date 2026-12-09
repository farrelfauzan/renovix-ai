import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import type { SnapshotTransferInput } from "../types/snapshot-transfer-input";

/**
 * The queries on `purchase_snapshot_transfers` (RNX-56, D616): append-only (a trigger refuses UPDATE and DELETE), one
 * row per company snapshot handed to a company's new owner. The table defines who holds a snapshot now, so the one
 * holder query lives here (heldSnapshotsSql) and every entitlement read embeds it.
 */
@Injectable()
export class PurchaseSnapshotTransferRepository {
  /**
   * The one holder helper (D616): the `purchase_snapshots` rows whose current holder is `holder` (a SQL value: a bound
   * user id, or a column such as u."id" in a correlated query). A snapshot's holder is the to-user of its latest
   * transfer (created_at, then id), or its buyer when it has no transfer. Every Enterprise gate reads entitlements
   * through it (findPackageSnapshots, hasPackagePurchase, the back-office user list); revenue and sales keep the buyer.
   * The candidates come from the buyer index and the to-user index; the latest transfer from the (snapshot_id,
   * created_at DESC, id DESC) index.
   */
  static heldSnapshotsSql(holder: Prisma.Sql): Prisma.Sql {
    return Prisma.sql`
      SELECT ps.* FROM purchase_snapshots ps
      WHERE ps.id IN (
        SELECT b.id FROM purchase_snapshots b WHERE b.buyer_user_id = ${holder}
        UNION ALL
        SELECT t.snapshot_id FROM purchase_snapshot_transfers t WHERE t.to_user_id = ${holder}
      )
      AND COALESCE((
        SELECT l.to_user_id FROM purchase_snapshot_transfers l WHERE l.snapshot_id = ps.id
        ORDER BY l.created_at DESC, l.id DESC LIMIT 1
      ), ps.buyer_user_id) = ${holder}`;
  }

  /**
   * Hands the company's snapshots to the new owner: one row for each package snapshot the previous owner holds now
   * with collaboration enabled (the company's Enterprise snapshots, D616). One statement in the transfer's
   * transaction; created_at is the clock at the insert (not the transaction start), so a later transfer always sorts
   * after it. Returns the number of rows written.
   */
  createCompanyTransfers({ companyId, fromUserId, toUserId, actorUserId }: SnapshotTransferInput, tx: DbTransaction): Promise<number> {
    const held = PurchaseSnapshotTransferRepository.heldSnapshotsSql(Prisma.sql`${fromUserId}`);
    return tx.$executeRaw`
      INSERT INTO purchase_snapshot_transfers (id, snapshot_id, from_user_id, to_user_id, company_id, actor_user_id, created_at)
      SELECT gen_random_uuid()::text, h.id, ${fromUserId}, ${toUserId}, ${companyId}, ${actorUserId}, clock_timestamp()
      FROM (${held}) h
      WHERE h.package_version_id IS NOT NULL AND h.collaboration_enabled = true`;
  }
}
