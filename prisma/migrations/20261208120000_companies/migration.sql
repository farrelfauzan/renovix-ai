-- RNX-31 (31a): the Enterprise company. A company has one owner (a user, unique), and its pool is the `paid` credit
-- account whose company_id is the company's id. An agent run inside a workspace whose owner has a company is paid
-- from that pool when the runner is the owner or an active member of the workspace (docs/credits.md section 5).
-- Changes no data: one new empty table, its unique index and its foreign key to users. No data migration (D190):
-- the tests create companies until the proposal flow (RX-32, RX-101) does. company_contracts.company_id and
-- credit_accounts.company_id keep having no foreign key.
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against
-- a test database migrated to main.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration.
-- Rollback (manual; run it with the RNX-31 code gone, which reads the table). It loses every company:
-- BEGIN;
-- DROP TABLE "companies";
-- COMMIT;
BEGIN;

-- CreateTable
CREATE TABLE "companies" (
    "id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_owner_user_id_key" ON "companies"("owner_user_id");

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
