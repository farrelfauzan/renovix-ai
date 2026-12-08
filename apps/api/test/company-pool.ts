import { randomUUID } from "node:crypto";
import { Prisma } from "@generated/prisma/client.js";
import type { Company } from "@generated/prisma/client.js";
import type { PrismaService } from "../src/app/prisma/prisma.service";
import { TransactionService } from "../src/app/prisma/transaction.service";
import { CreditLedgerService } from "../src/app/billing/service/credit-ledger.service";
import { CreditAccountRepository } from "../src/app/billing/repository/credit-account.repository";
import { CreditLedgerEntryRepository } from "../src/app/billing/repository/credit-ledger-entry.repository";

/**
 * RNX-31: a company owned by this user, with its pool (the company's `paid` wallet) funded through the credit ledger
 * with one `bonus` entry of `credits` (none for 0), appended by the real CreditLedgerService. The tests create
 * companies (D190: no data migration).
 */
export async function createCompanyPool(prisma: PrismaService, ownerUserId: string, credits: string | number): Promise<Company> {
  const company = await prisma.company.create({ data: { ownerUserId } });
  if (new Prisma.Decimal(credits).isZero()) return company;
  const ledger = new CreditLedgerService(
    new TransactionService(prisma),
    new CreditAccountRepository(prisma),
    new CreditLedgerEntryRepository(prisma),
  );
  const key = `test-pool-funding:${randomUUID()}`;
  await ledger.appendEntry({
    owner: { companyId: company.id },
    wallet: "paid",
    type: "bonus",
    amount: new Prisma.Decimal(credits),
    memberUserId: ownerUserId,
    reference: key,
    idempotencyKey: key,
  });
  return company;
}
