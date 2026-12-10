-- RNX-471 (D617, D46): the bank-transfer details an Enterprise customer pays the first invoice to. One nullable jsonb
-- column on enterprise_invoices, bank_transfer: a copy of the enterpriseBankTransfer platform setting taken when the
-- request is approved, so a later change of the setting never changes an invoice already sent. The setting itself is
-- a platform_settings row written in Settings, not here.
-- Changes no data: one new nullable column on existing rows (it stays null). No data migration (D190).
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against a
-- database migrated to main.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration.
-- Rollback (manual; run it with the RNX-471 code gone, which reads and writes the column). It loses the bank details
-- copied onto each invoice:
-- BEGIN;
-- ALTER TABLE "enterprise_invoices" DROP COLUMN "bank_transfer";
-- COMMIT;
BEGIN;

-- AlterTable
ALTER TABLE "enterprise_invoices" ADD COLUMN     "bank_transfer" JSONB;

COMMIT;
