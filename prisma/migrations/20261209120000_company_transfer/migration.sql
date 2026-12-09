-- RNX-56: a company's second admin and the transfer of a company's Enterprise snapshots to its new owner (D616).
-- companies.second_admin_user_id: at most one second admin per company (D591), never the owner (CHECK), and a user is
-- the second admin of one company at most (unique). purchase_snapshot_transfers: one row per company snapshot handed
-- to the new owner by a transfer; append-only like purchase_snapshots (D37), so a snapshot's current holder is the
-- to_user_id of its latest row, or its buyer without one. Changes no data: one new nullable column, one new empty
-- table, their indexes, foreign keys, CHECKs and the append-only trigger (it reuses the function of
-- 20261015150000_offer_catalog).
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against
-- a test database migrated to main, plus the hand-written CHECKs and trigger below.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration.
-- Rollback (manual; run it with the RNX-56 code gone, which reads both). It loses every transfer and second admin:
-- BEGIN;
-- DROP TABLE "purchase_snapshot_transfers";
-- ALTER TABLE "companies" DROP COLUMN "second_admin_user_id";
-- COMMIT;
BEGIN;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "second_admin_user_id" TEXT;

-- CreateTable
CREATE TABLE "purchase_snapshot_transfers" (
    "id" TEXT NOT NULL,
    "snapshot_id" TEXT NOT NULL,
    "from_user_id" TEXT NOT NULL,
    "to_user_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "actor_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_snapshot_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_snapshot_transfers_snapshot_id_created_at_id_idx" ON "purchase_snapshot_transfers"("snapshot_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "purchase_snapshot_transfers_to_user_id_idx" ON "purchase_snapshot_transfers"("to_user_id");

-- CreateIndex
CREATE INDEX "purchase_snapshot_transfers_company_id_idx" ON "purchase_snapshot_transfers"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "companies_second_admin_user_id_key" ON "companies"("second_admin_user_id");

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_second_admin_user_id_fkey" FOREIGN KEY ("second_admin_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "purchase_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: the second admin is never the owner (the owner cannot hold both roles; a transfer to the second admin
-- clears the column in the same update). NULL passes.
ALTER TABLE "companies" ADD CONSTRAINT "companies_second_admin_not_owner_check"
    CHECK ("second_admin_user_id" <> "owner_user_id");

-- Hand-written: a transfer hands a snapshot to someone else.
ALTER TABLE "purchase_snapshot_transfers" ADD CONSTRAINT "purchase_snapshot_transfers_from_to_check"
    CHECK ("from_user_id" <> "to_user_id");

-- Hand-written: append-only, like purchase_snapshots (D37). TRUNCATE stays allowed for the tests (resetDatabase).
CREATE TRIGGER "purchase_snapshot_transfers_append_only" BEFORE UPDATE OR DELETE ON "purchase_snapshot_transfers"
    FOR EACH STATEMENT EXECUTE FUNCTION "refuse_update_delete_append_only"();

COMMIT;
