import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { ModelPriceSnapshot } from "../types/model-price-snapshot";
import type { PendingPriceDiffInput } from "../types/pending-price-diff-input";
import type { PendingPriceDiffRecord } from "../types/pending-price-diff-record";
import type { PriceDiffClaim } from "../types/price-diff-claim";
import type { RawModelPriceRow } from "../types/raw-model-price-row";
import { toModelPriceSnapshot } from "../utils/to-model-price-snapshot";

/**
 * The queries on `model_price_diffs` (RNX-431): the price refresh records each model's pending diff, an admin applies or
 * dismisses them. At most one pending row per model (the partial unique index model_price_diffs_pending_model_id_key);
 * every write is one conditional statement on it, never a read followed by a write.
 */
@Injectable()
export class ModelPriceDiffRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records the model's pending diff: inserts it, or, when the model already has one, replaces its prices, flag and
   * reasons only if its new prices differ (INSERT ... ON CONFLICT on the partial unique index ... DO UPDATE ... WHERE).
   * A concurrent insert for the same model waits for the other transaction and then updates or skips, so two runs never
   * create a second pending row. True when this call created the row or changed its new prices: only then may the
   * caller write the alert rows, in the same transaction.
   */
  async recordPending(diff: PendingPriceDiffInput, tx: DbTransaction): Promise<boolean> {
    const { oldPrices, newPrices } = diff;
    const rows = await tx.$queryRaw<unknown[]>`
      INSERT INTO "model_price_diffs" (
        "id", "model_id", "old_input_price", "old_output_price", "old_cached_input_price",
        "new_input_price", "new_output_price", "new_cached_input_price", "flagged", "flag_reasons", "updated_at")
      VALUES (
        gen_random_uuid()::text, ${diff.modelId},
        ${oldPrices.inputPrice.toFixed()}::decimal, ${oldPrices.outputPrice.toFixed()}::decimal, ${oldPrices.cachedInputPrice?.toFixed() ?? null}::decimal,
        ${newPrices.inputPrice.toFixed()}::decimal, ${newPrices.outputPrice.toFixed()}::decimal, ${newPrices.cachedInputPrice?.toFixed() ?? null}::decimal,
        ${diff.flagged}, ${[...diff.flagReasons]}::text[], now())
      ON CONFLICT ("model_id") WHERE "status" = 'pending' DO UPDATE SET
        "old_input_price" = EXCLUDED."old_input_price",
        "old_output_price" = EXCLUDED."old_output_price",
        "old_cached_input_price" = EXCLUDED."old_cached_input_price",
        "new_input_price" = EXCLUDED."new_input_price",
        "new_output_price" = EXCLUDED."new_output_price",
        "new_cached_input_price" = EXCLUDED."new_cached_input_price",
        "flagged" = EXCLUDED."flagged",
        "flag_reasons" = EXCLUDED."flag_reasons",
        "updated_at" = now()
      WHERE ("model_price_diffs"."new_input_price", "model_price_diffs"."new_output_price", "model_price_diffs"."new_cached_input_price")
        IS DISTINCT FROM (EXCLUDED."new_input_price", EXCLUDED."new_output_price", EXCLUDED."new_cached_input_price")
      RETURNING "id"`;
    return rows.length > 0;
  }

  /** Dismisses the model's pending diff, if any, with no admin (the job: the provider's prices went back to the stored ones). The number dismissed, 0 or 1. */
  dismissPendingOfModel(modelId: string, reason: string): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "model_price_diffs"
      SET "status" = 'dismissed', "decided_at" = now(), "decided_reason" = ${reason}, "updated_at" = now()
      WHERE "model_id" = ${modelId} AND "status" = 'pending'`;
  }

  /** Every pending diff with its model's slug, name and provider id, oldest first. */
  findPending(): Promise<PendingPriceDiffRecord[]> {
    return this.prisma.modelPriceDiff.findMany({
      where: { status: "pending" },
      include: { model: { select: { slug: true, modelName: true, providerId: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }

  /**
   * D587: the prices of the models whose latest admin decision was a dismissal, by model id, in one query. The job uses
   * them to stay quiet while the provider still lists a price an admin dismissed. A later apply is the latest decision,
   * so it ends the silence; the job's own dismissals (no admin) are not decisions and are skipped.
   */
  async findAdminDismissedPrices(modelIds: readonly string[]): Promise<Map<string, ModelPriceSnapshot>> {
    if (modelIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<(RawModelPriceRow & { status: string })[]>`
      SELECT DISTINCT ON (d."model_id") d."model_id" AS "modelId", '' AS "slug", d."status"::text AS "status",
             d."new_input_price"::text AS "inputPrice", d."new_output_price"::text AS "outputPrice",
             d."new_cached_input_price"::text AS "cachedInputPrice"
      FROM "model_price_diffs" d
      WHERE d."model_id" = ANY(${[...modelIds]}::text[]) AND d."decided_by_admin_id" IS NOT NULL
      ORDER BY d."model_id", d."decided_at" DESC`;
    return new Map(rows.filter((row) => row.status === "dismissed").map((row) => [row.modelId, toModelPriceSnapshot(row)]));
  }

  /**
   * Takes over the listed pending diffs for an admin decision: marks them applied or dismissed with the admin, the time
   * and the reason, and returns each one's model and new prices. A listed row is taken only while it is still pending and
   * its `updated_at` (to the millisecond, as the list returned it) is unchanged, so a row a job run changed after the
   * list is not taken; the caller compares the count with the list. The rows are locked in id order (FOR UPDATE) and the
   * update keeps `status = 'pending'`, so of two decisions at the same time the second waits, then finds those rows no
   * longer pending and takes none of them. Only inside a transaction (the apply writes the prices in the same one).
   */
  async claimPending(claim: PriceDiffClaim, tx: DbTransaction): Promise<ModelPriceSnapshot[]> {
    const rows = await tx.$queryRaw<RawModelPriceRow[]>`
      WITH "listed" AS (
        SELECT * FROM unnest(${claim.diffs.map((diff) => diff.id)}::text[], ${claim.diffs.map((diff) => diff.updatedAt)}::timestamptz[]) AS l("id", "updated_at")
      ), "pending" AS (
        SELECT d."id" FROM "model_price_diffs" d JOIN "listed" l ON l."id" = d."id"
        WHERE d."status" = 'pending' AND date_trunc('milliseconds', d."updated_at") = l."updated_at"
        ORDER BY d."id" FOR UPDATE OF d
      )
      UPDATE "model_price_diffs" d
      SET "status" = ${claim.status}::"ModelPriceDiffStatus", "decided_at" = now(), "decided_by_admin_id" = ${claim.adminId},
          "decided_reason" = ${claim.reason}, "updated_at" = now()
      FROM "pending"
      WHERE d."id" = "pending"."id" AND d."status" = 'pending'
      RETURNING d."model_id" AS "modelId", (SELECT m."slug" FROM "ai_models" m WHERE m."id" = d."model_id") AS "slug",
                d."new_input_price"::text AS "inputPrice", d."new_output_price"::text AS "outputPrice",
                d."new_cached_input_price"::text AS "cachedInputPrice"`;
    return rows.map(toModelPriceSnapshot);
  }
}
