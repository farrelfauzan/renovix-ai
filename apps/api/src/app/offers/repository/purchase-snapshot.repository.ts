import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { PurchaseSnapshotTransferRepository } from "./purchase-snapshot-transfer.repository";

/** The queries on `purchase_snapshots` (RX-86). Snapshots are only ever inserted. */
@Injectable()
export class PurchaseSnapshotRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts a purchase snapshot. */
  create(data: Prisma.PurchaseSnapshotUncheckedCreateInput, tx: DbTransaction) {
    return tx.purchaseSnapshot.create({ data });
  }

  /**
   * True when the user holds a package (Starter or Pro): bought through a checkout (RNX-35, D36, D37), granted by a code
   * (RNX-251) or handed over with a company (RNX-56: the holder, not the buyer, D616).
   */
  async hasPackagePurchase(userId: string, tx?: DbTransaction): Promise<boolean> {
    const held = PurchaseSnapshotTransferRepository.heldSnapshotsSql(Prisma.sql`${userId}`);
    const rows = await (tx ?? this.prisma).$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM (${held}) h WHERE h.package_version_id IS NOT NULL) AS found`;
    return rows[0].found;
  }

  /**
   * All package snapshots the user holds (RNX-56: the current holder, D616), aggregated independently of purchase
   * order; top-ups are excluded. The name and order are those of the highest display order, then the newest.
   */
  findPackageSnapshots(holderUserId: string, tx?: DbTransaction) {
    const db = tx ?? this.prisma;
    const held = PurchaseSnapshotTransferRepository.heldSnapshotsSql(Prisma.sql`${holderUserId}`);
    return db.$queryRaw<[{ snapshotId: string; packageVersionId: string; packageName: string; displayOrder: number; maxAgents: number | null; maxConnectedTools: number | null; apiAccess: boolean | null; collaborationEnabled: boolean | null; allowedChannels: string[] | null; allowedTiers: string[] | null }]>`
      WITH package_rows AS (
        SELECT * FROM (${held}) h WHERE h.package_version_id IS NOT NULL
      ), aggregated AS (
          SELECT MAX(max_agents) AS "maxAgents", MAX(max_connected_tools) AS "maxConnectedTools",
          BOOL_OR(api_access) AS "apiAccess", BOOL_OR(collaboration_enabled) AS "collaborationEnabled",
          ARRAY(SELECT DISTINCT c FROM package_rows r CROSS JOIN LATERAL unnest(r.allowed_channels) c ORDER BY c) AS "allowedChannels",
          ARRAY(SELECT DISTINCT t FROM package_rows r CROSS JOIN LATERAL unnest(r.allowed_tiers) t ORDER BY t) AS "allowedTiers"
        FROM package_rows
      )
      SELECT
        ps.id AS "snapshotId", ps.package_version_id AS "packageVersionId",
        p.name AS "packageName", p.display_order AS "displayOrder",
        a."maxAgents", a."maxConnectedTools", a."apiAccess", a."collaborationEnabled", a."allowedChannels", a."allowedTiers"
      FROM package_rows ps
      JOIN package_versions pv ON pv.id = ps.package_version_id
      JOIN packages p ON p.id = pv.package_id
      CROSS JOIN aggregated a
      ORDER BY p.display_order DESC, ps.created_at DESC, ps.id ASC
      LIMIT 1
    `;
  }
}
