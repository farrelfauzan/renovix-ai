-- RNX-465 (D596, D617): marking an Enterprise invoice paid. Three nullable columns on enterprise_invoices: paid_at (when
-- staff marked it paid), paid_by_admin_id (who, a foreign key to admin_users) and proof_reference (the bank transfer
-- reference entered as proof). All three stay null while the invoice is unpaid; the application sets them once, with a
-- conditional UPDATE ... WHERE paid_at IS NULL.
-- Changes no data: three new nullable columns on existing rows (they stay null) and one foreign key. No data migration
-- (D190).
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against a
-- database migrated to main.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration.
-- Rollback (manual; run it with the RNX-465 code gone, which reads and writes the columns). It loses who marked which
-- invoice paid, when and with which proof:
-- BEGIN;
-- ALTER TABLE "enterprise_invoices" DROP CONSTRAINT "enterprise_invoices_paid_by_admin_id_fkey";
-- ALTER TABLE "enterprise_invoices" DROP COLUMN "paid_at", DROP COLUMN "paid_by_admin_id", DROP COLUMN "proof_reference";
-- COMMIT;
BEGIN;

-- AlterTable
ALTER TABLE "enterprise_invoices" ADD COLUMN     "paid_at" TIMESTAMPTZ,
ADD COLUMN     "paid_by_admin_id" TEXT,
ADD COLUMN     "proof_reference" TEXT;

-- AddForeignKey
ALTER TABLE "enterprise_invoices" ADD CONSTRAINT "enterprise_invoices_paid_by_admin_id_fkey" FOREIGN KEY ("paid_by_admin_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
