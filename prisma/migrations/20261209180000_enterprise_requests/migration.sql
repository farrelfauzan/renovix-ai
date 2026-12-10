-- RNX-32 (32a): Enterprise requests. company_profiles holds the requester's company as typed in the request form (one
-- row per request, never rewritten by a later request; legal_name, tax_id and billing_address stay null until RNX-469). enterprise_requests holds each request,
-- its status (submitted, then approved or rejected once), the reject reason, and the proposal: the chosen Enterprise
-- bundle version, and cap_policy (D2), top_up_roles (D18) and grace_days (D27), which stay null ("not set", D617 Q2).
-- enterprise_invoices holds the first invoice of an approved request (D617 Q4): the USD amount, the USD to IDR rate with
-- its date and source, and the rupiah amount, all frozen at approval, and the due date. users_email_domain_idx serves
-- the back-office list's same-domain sign-up count (an expression index, which Prisma cannot declare; `migrate diff`
-- does not compare it).
-- Changes no data: one new enum, three new empty tables, their indexes and foreign keys, and one new index on users.
-- No data migration (D190).
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against a
-- database migrated to main, plus by hand: tools_used NOT NULL (Prisma ignores nullability on list columns, so the
-- generated script leaves it nullable) and users_email_domain_idx.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration. Not CONCURRENTLY, which cannot run
-- in a transaction (nothing is deployed, D190).
-- Rollback (manual; run it with the RNX-32 code gone, which reads and writes the tables). It loses every request,
-- profile and invoice:
-- BEGIN;
-- DROP INDEX "users_email_domain_idx";
-- DROP TABLE "enterprise_invoices";
-- DROP TABLE "enterprise_requests";
-- DROP TABLE "company_profiles";
-- DROP TYPE "EnterpriseRequestStatus";
-- COMMIT;
BEGIN;

-- CreateEnum
CREATE TYPE "EnterpriseRequestStatus" AS ENUM ('submitted', 'approved', 'rejected');

-- CreateTable
CREATE TABLE "company_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "size_band" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "tools_used" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "expected_seats" INTEGER NOT NULL,
    "use_cases" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "work_email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "start_timing" TEXT,
    "legal_name" TEXT,
    "tax_id" TEXT,
    "billing_address" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "company_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enterprise_requests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "company_profile_id" TEXT NOT NULL,
    "status" "EnterpriseRequestStatus" NOT NULL DEFAULT 'submitted',
    "reject_reason" TEXT,
    "proposed_bundle_version_id" TEXT,
    "cap_policy" TEXT,
    "top_up_roles" JSONB,
    "grace_days" INTEGER,
    "decided_by_admin_id" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enterprise_invoices" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "bundle_version_id" TEXT NOT NULL,
    "amount_usd_cents" INTEGER NOT NULL,
    "exchange_rate" DECIMAL(18,6) NOT NULL,
    "exchange_rate_date" DATE NOT NULL,
    "exchange_rate_source" TEXT NOT NULL,
    "amount_rupiah" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_profiles_user_id_idx" ON "company_profiles"("user_id");

-- CreateIndex
CREATE INDEX "enterprise_requests_status_created_at_idx" ON "enterprise_requests"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "enterprise_requests_user_id_idx" ON "enterprise_requests"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_requests_company_profile_id_key" ON "enterprise_requests"("company_profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_invoices_request_id_key" ON "enterprise_invoices"("request_id");

-- CreateIndex (by hand: an expression index)
CREATE INDEX "users_email_domain_idx" ON "users"(lower(split_part("email", '@', 2)));

-- AddForeignKey
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_requests" ADD CONSTRAINT "enterprise_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_requests" ADD CONSTRAINT "enterprise_requests_company_profile_id_fkey" FOREIGN KEY ("company_profile_id") REFERENCES "company_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_requests" ADD CONSTRAINT "enterprise_requests_proposed_bundle_version_id_fkey" FOREIGN KEY ("proposed_bundle_version_id") REFERENCES "enterprise_bundle_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_requests" ADD CONSTRAINT "enterprise_requests_decided_by_admin_id_fkey" FOREIGN KEY ("decided_by_admin_id") REFERENCES "admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_invoices" ADD CONSTRAINT "enterprise_invoices_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "enterprise_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_invoices" ADD CONSTRAINT "enterprise_invoices_bundle_version_id_fkey" FOREIGN KEY ("bundle_version_id") REFERENCES "enterprise_bundle_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
