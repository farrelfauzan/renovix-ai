import { randomUUID } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { PurchaseSnapshotTransferRepository } from "../../offers/repository/purchase-snapshot-transfer.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { TransactionService } from "../../prisma/transaction.service";
import { USAGE_GROUPINGS } from "../config/usage-groupings";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser } from "../../../../test/factories";
import { seedAccount, seedCall, seedPackageVersion } from "../../../../test/usage-seed";
import { UsageRollupRepository } from "./usage-rollup.repository";

// RNX-56 AC8 (D616): after a company transfer the revenue and sales reports keep the buyer: the previous owner's paid
// calls stay priced from the Enterprise snapshot they bought, the new owner's are not, and the sale is counted once.
// Live and built days, on the test database. Made-up values only.

const DAY = "2026-10-05";
/** 10:00 Asia/Jakarta on DAY, and later that day. */
const AT = (hour: number): string => `${DAY}T${String(hour).padStart(2, "0")}:00:00Z`;
const TOKENS = { new: 100, cached: 0, out: 20, reasoning: null };
const COST = { lowUsd: "0.01", highUsd: "0.01", lowIdr: "165", highIdr: "165" };

describe("RNX-56 AC8: revenue and sales keep the buyer after a transfer (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let rollups: UsageRollupRepository;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({}));
    rollups = moduleRef.get(UsageRollupRepository);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  /** The previous owner's Enterprise purchase (collaboration on, 100 credits for $10 / Rp 165,000) and its top_up entry. */
  const seedEnterprisePurchase = async (buyerUserId: string, accountId: string): Promise<string> => {
    const versionId = await seedPackageVersion(prisma, { priceUsdCents: 1000, credits: "100" });
    const paymentId = `pay-${randomUUID()}`;
    await prisma.$executeRaw`
      INSERT INTO purchase_snapshots (id, buyer_user_id, package_version_id, price_usd_cents, exchange_rate, exchange_rate_date,
        exchange_rate_source, price_rupiah, credits_granted, allowed_channels, allowed_tiers, collaboration_enabled, payment_id, created_at)
      VALUES (${randomUUID()}, ${buyerUserId}, ${versionId}, 1000, 16500, ${DAY}::date, 'test', 165000, 100, ARRAY[]::text[],
        ARRAY['standard']::text[], true, ${paymentId}, ${AT(1)}::timestamptz)`;
    await prisma.$executeRaw`
      INSERT INTO credit_ledger_entries (id, account_id, wallet, seq, type, amount, balance_after, member_user_id, reference, idempotency_key, created_at)
      VALUES (${randomUUID()}, ${accountId}, 'paid', 1, 'top_up', 100, 100, ${buyerUserId}, ${paymentId}, ${`top_up:${paymentId}`}, ${AT(1)}::timestamptz)`;
    return versionId;
  };

  it("the previous owner's calls stay priced from their purchase, the new owner's are not; the sale stays one entry", async () => {
    const previous = await createUser(prisma);
    const next = await createUser(prisma);
    const previousPaid = await seedAccount(prisma, { userId: previous.id, wallet: "paid" });
    const nextPaid = await seedAccount(prisma, { userId: next.id, wallet: "paid" });
    const versionId = await seedEnterprisePurchase(previous.id, previousPaid);
    const company = await prisma.company.create({ data: { ownerUserId: previous.id } });
    const written = await moduleRef.get(TransactionService).run((tx) =>
      moduleRef.get(PurchaseSnapshotTransferRepository).createCompanyTransfers({ companyId: company.id, fromUserId: previous.id, toUserId: next.id, actorUserId: previous.id }, tx));
    const call = { wallet: "paid" as const, credits: "2", providerId: null, tier: "standard", tokens: TOKENS, cost: COST };
    await seedCall(prisma, { ...call, accountId: previousPaid, memberUserId: previous.id, at: AT(3), model: "m-previous" });
    await seedCall(prisma, { ...call, accountId: nextPaid, memberUserId: next.id, at: AT(4), model: "m-next" });

    const live = await rollups.sumUsage([], [DAY], USAGE_GROUPINGS.profit);
    const liveSales = await rollups.sumCreditSales([], [DAY]);
    await rollups.buildDay(DAY);
    const built = await rollups.sumUsage([DAY], [], USAGE_GROUPINGS.profit);

    expect(written).toBe(1);
    for (const rows of [live, built]) {
      const byModel = new Map(rows.map((row) => [row.providerModelId, [row.packageVersionId, row.revenueUnknownCalls, Number(row.revenueIdr)]]));
      expect(byModel).toEqual(
        new Map([
          ["m-previous", [versionId, 0, 3300]],
          ["m-next", [null, 1, 0]],
        ]),
      );
    }
    expect(liveSales.map((row) => [row.packageVersionId, row.entries])).toEqual([[versionId, 1]]);
  });
});
