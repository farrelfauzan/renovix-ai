-- RNX-431: the daily price refresh (RX-21) records a model's new provider prices as a pending diff instead of writing
-- them to ai_models; an admin applies or dismisses the pending diffs (POST /admin/models/price-diff/apply, /dismiss).
-- model_price_diffs holds one row per recorded change: the model's prices when it was recorded (old_*), the provider's
-- (new_*, same DECIMAL(18,12) as ai_models), whether it raised an alert (flagged, with the alert texts in
-- flag_reasons), its status and the decision (when, which admin, the reason; decided_by_admin_id is null when the job
-- dismissed the row itself because the provider's prices went back to the stored ones).
-- The partial unique index on (model_id) WHERE status = 'pending' allows one pending row per model: the job writes it
-- with INSERT ... ON CONFLICT on that index, so two runs at the same time (several API containers) never create a
-- second pending row.
-- Changes no data: one new enum, one new empty table, two new indexes.
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against a
-- test database migrated to main; the index predicate is written as Postgres prints it, as in the schema. flag_reasons
-- is NOT NULL here by hand: Prisma ignores nullability on list columns, so the generated script leaves it nullable.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration. Not CONCURRENTLY, which cannot
-- run in a transaction (nothing is deployed, D190).
-- Rollback (manual; run it with the RNX-431 code gone, which reads and writes the table). It loses the pending and
-- decided diffs; the next price refresh records the pending ones again:
-- BEGIN;
-- DROP TABLE "model_price_diffs";
-- DROP TYPE "ModelPriceDiffStatus";
-- COMMIT;
BEGIN;

-- CreateEnum
CREATE TYPE "ModelPriceDiffStatus" AS ENUM ('pending', 'applied', 'dismissed');

-- CreateTable
CREATE TABLE "model_price_diffs" (
    "id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "old_input_price" DECIMAL(18,12) NOT NULL,
    "old_output_price" DECIMAL(18,12) NOT NULL,
    "old_cached_input_price" DECIMAL(18,12),
    "new_input_price" DECIMAL(18,12) NOT NULL,
    "new_output_price" DECIMAL(18,12) NOT NULL,
    "new_cached_input_price" DECIMAL(18,12),
    "flagged" BOOLEAN NOT NULL,
    "flag_reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "ModelPriceDiffStatus" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "decided_at" TIMESTAMPTZ,
    "decided_by_admin_id" TEXT,
    "decided_reason" TEXT,

    CONSTRAINT "model_price_diffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "model_price_diffs_decided_by_admin_id_idx" ON "model_price_diffs"("decided_by_admin_id");

-- CreateIndex
CREATE UNIQUE INDEX "model_price_diffs_pending_model_id_key" ON "model_price_diffs"("model_id") WHERE (status = 'pending'::"ModelPriceDiffStatus");

-- AddForeignKey
ALTER TABLE "model_price_diffs" ADD CONSTRAINT "model_price_diffs_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_price_diffs" ADD CONSTRAINT "model_price_diffs_decided_by_admin_id_fkey" FOREIGN KEY ("decided_by_admin_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
