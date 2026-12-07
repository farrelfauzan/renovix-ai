import { ConflictException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { seedAdminRoles } from "../../../../test/admin-auth";
import { createModel, createProvider } from "../../../../test/factories";
import { resetDatabase } from "../../../../test/test-database";
import { createTestModule } from "../../../../test/test-module";
import { ModelRegistryService } from "../../config/model-registry.service";
import { AiModelRepository } from "../../config/repository/ai-model.repository";
import { ModelPriceDiffRepository } from "../../config/repository/model-price-diff.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { TransactionService } from "../../prisma/transaction.service";
import { AdminModelPriceDiffService } from "./admin-model-price-diff.service";

// RNX-431 (test database — needs TEST_DATABASE_URL): two admins applying the pending price diffs at the same moment.
// The decision claims the pending rows with one conditional update, so only one apply writes the prices; the other
// finds nothing pending (409) and writes nothing.

describe("RNX-431: concurrent applies of the pending price diffs (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: AdminModelPriceDiffService;
  const registry = { expireCache: jest.fn() };

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      providers: [AdminModelPriceDiffService, { provide: ModelRegistryService, useValue: registry }],
    }));
    service = moduleRef.get(AdminModelPriceDiffService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    registry.expireCache.mockClear();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => moduleRef?.close());

  const createAdminRow = async (email: string) => {
    await seedAdminRoles(prisma);
    return prisma.adminUser.create({ data: { email, passwordHash: "not-a-real-hash", role: "operations" } });
  };

  /** Two models with a pending diff each (old = the stored prices, new = higher ones). */
  const seedPendingDiffs = async (adminId: string) => {
    const provider = await createProvider(prisma, { createdByAdminId: adminId });
    const models = [
      await createModel(prisma, { providerRecordId: provider.id, inputPrice: "0.000001", outputPrice: "0.000002" }),
      await createModel(prisma, { providerRecordId: provider.id, inputPrice: "0.000001", outputPrice: "0.000002" }),
    ];
    for (const model of models) {
      await prisma.modelPriceDiff.create({
        data: {
          modelId: model.id,
          oldInputPrice: "0.000001",
          oldOutputPrice: "0.000002",
          newInputPrice: "0.000003",
          newOutputPrice: "0.000004",
          flagged: true,
        },
      });
    }
    return models;
  };

  /** Holds every caller of claimPending until `callers` have arrived, then lets all through at once (docs/testing.md, race tests). */
  const holdCallersAtClaimPending = (callers: number) => {
    const repository = moduleRef.get(ModelPriceDiffRepository);
    const claimPending = repository.claimPending.bind(repository);
    let arrived = 0;
    let releaseAll!: () => void;
    const allArrived = new Promise<void>((resolve) => (releaseAll = resolve));
    const heldClaimPending = async (...args: Parameters<typeof claimPending>) => {
      arrived += 1;
      if (arrived === callers) releaseAll();
      await allArrived;
      return claimPending(...args);
    };
    jest.spyOn(repository, "claimPending").mockImplementation(heldClaimPending as typeof claimPending);
  };

  it("two applies at the same moment: the prices are written once, one apply reports 2 applied and the other 409 with nothing applied", async () => {
    const inputFirstAdmin = await createAdminRow("first-431@example.com");
    const inputSecondAdmin = await createAdminRow("second-431@example.com");
    const models = await seedPendingDiffs(inputFirstAdmin.id);
    holdCallersAtClaimPending(2);
    const updatePrices = jest.spyOn(moduleRef.get(AiModelRepository), "updatePrices");
    const transactions = moduleRef.get(TransactionService);
    // Both admins were shown the same list (the GET before either decided).
    const inputListed = (await prisma.modelPriceDiff.findMany({ where: { status: "pending" } })).map(({ id, updatedAt }) => ({ id, updatedAt }));
    const applyAs = (adminId: string) => transactions.run((tx) => service.apply({ adminId, reason: `apply by ${adminId}`, diffs: inputListed }, tx));

    const actualOutcomes = await Promise.allSettled([applyAs(inputFirstAdmin.id), applyAs(inputSecondAdmin.id)]);

    const fulfilled = actualOutcomes.filter((outcome) => outcome.status === "fulfilled");
    const rejected = actualOutcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
    expect(fulfilled.map((outcome) => outcome.value.result)).toEqual([{ applied: 2 }]);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    expect(updatePrices).toHaveBeenCalledTimes(2);
    const actualDiffs = await prisma.modelPriceDiff.findMany();
    expect(new Set(actualDiffs.map((diff) => `${diff.status}:${diff.decidedByAdminId}:${diff.decidedReason}`)).size).toBe(1);
    expect(actualDiffs.every((diff) => diff.status === "applied")).toBe(true);
    for (const model of models) {
      const stored = await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } });
      expect([stored.inputPrice.toFixed(), stored.outputPrice.toFixed()]).toEqual(["0.000003", "0.000004"]);
      expect(stored.priceUpdatedAt).not.toBeNull();
    }
    expect(registry.expireCache).toHaveBeenCalledTimes(1);
  });
});
