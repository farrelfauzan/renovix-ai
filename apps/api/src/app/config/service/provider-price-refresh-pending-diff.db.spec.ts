import { Logger } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { ModelPriceDiffRepository } from "../repository/model-price-diff.repository";
import { ProviderPriceRefreshService } from "./provider-price-refresh.service";
import { seedAdminRoles } from "../../../../test/admin-auth";

// RNX-431 (test database — needs TEST_DATABASE_URL): the daily price refresh records a pending price diff instead of
// writing the provider's prices to ai_models, at most one pending diff per model, and writes its alert rows only when it
// creates the diff or changes its new prices. The provider is a fake list-models (no key, no network).

describe("RNX-431: the price refresh records a pending diff instead of writing prices (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let refresh: ProviderPriceRefreshService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [ProviderPriceRefreshService] }));
    refresh = moduleRef.get(ProviderPriceRefreshService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => moduleRef?.close());

  const STORED_INPUT = "0.0000001";
  const STORED_OUTPUT = "0.0000002";

  const createModel = (providerId: string) =>
    prisma.aiModel.create({
      data: {
        slug: providerId,
        modelName: `Model ${providerId}`,
        provider: "openrouter",
        providerId,
        inputPrice: STORED_INPUT,
        outputPrice: STORED_OUTPUT,
        maxTokens: 8192,
        tier: "standard",
      },
    });

  /** The fake provider lists each model at these input and output prices (no cached price). */
  const listAt = (prices: Record<string, { input: string; output: string }>) =>
    refresh.setListModeler(async () =>
      Object.entries(prices).map(([providerId, { input, output }]) => ({ providerId, inputPrice: input, outputPrice: output, cachedInputPrice: null })),
    );

  const pricesOf = async (id: string) => {
    const model = await prisma.aiModel.findUniqueOrThrow({ where: { id } });
    return [model.inputPrice.toFixed(), model.outputPrice.toFixed(), model.priceUpdatedAt];
  };

  /**
   * Holds every caller of ModelPriceDiffRepository.recordPending until `callers` have arrived, then lets all through at
   * once (docs/testing.md, race tests), so the upserts of two runs overlap.
   */
  const holdCallersAtRecordPending = (callers: number) => {
    const repository = moduleRef.get(ModelPriceDiffRepository);
    const recordPending = repository.recordPending.bind(repository);
    let arrived = 0;
    let releaseAll!: () => void;
    const allArrived = new Promise<void>((resolve) => (releaseAll = resolve));
    const heldRecordPending = async (...args: Parameters<typeof recordPending>) => {
      arrived += 1;
      if (arrived === callers) releaseAll();
      await allArrived;
      return recordPending(...args);
    };
    jest.spyOn(repository, "recordPending").mockImplementation(heldRecordPending as typeof recordPending);
  };

  it("AC1: with new prices listed, no AiModel price changes and a pending diff exists, flagged only where above the alert ratio", async () => {
    const inputBig = await createModel("vendor/big-move");
    const inputSmall = await createModel("vendor/small-move");
    // big-move: input 0.0000001 -> 0.0000003 (200%, above the 0.2 default ratio). small-move: output 0.0000002 ->
    // 0.00000021 (5%, under it). With no tier rate row (read as 1/1/1), small-move costs 0.36 x 0.1 + 0.54 x 0.1 +
    // 0.10 x 0.21 = 0.111 per credit at the new prices, under the standard tier's 0.14 planning cost: no alert. big-move
    // costs 0.29, above it: flagged by both the price-moved and the planning-cost alert.
    listAt({
      "vendor/big-move": { input: "0.0000003", output: STORED_OUTPUT },
      "vendor/small-move": { input: STORED_INPUT, output: "0.00000021" },
    });

    const actualResult = await refresh.checkProviderPrices("openrouter");

    expect(actualResult).toEqual({ checked: 2, diffsRecorded: 2, alerted: 1 });
    expect(await pricesOf(inputBig.id)).toEqual([STORED_INPUT, STORED_OUTPUT, null]);
    expect(await pricesOf(inputSmall.id)).toEqual([STORED_INPUT, STORED_OUTPUT, null]);
    const actualDiffs = await prisma.modelPriceDiff.findMany({ orderBy: { model: { slug: "asc" } } });
    expect(actualDiffs.map((diff) => [diff.modelId, diff.status, diff.flagged, diff.newInputPrice.toFixed(), diff.newOutputPrice.toFixed()])).toEqual([
      [inputBig.id, "pending", true, "0.0000003", STORED_OUTPUT],
      [inputSmall.id, "pending", false, STORED_INPUT, "0.00000021"],
    ]);
    expect(actualDiffs[0].flagReasons.some((reason) => reason.includes("price moved more than"))).toBe(true);
    expect(actualDiffs[1].flagReasons).toEqual([]);
  });

  it("a second run with the same prices creates no second pending row and no second alert row", async () => {
    const model = await createModel("vendor/rise");
    listAt({ "vendor/rise": { input: "0.0000003", output: STORED_OUTPUT } });
    await refresh.checkProviderPrices("openrouter");
    const expectedDiff = await prisma.modelPriceDiff.findFirstOrThrow();
    const expectedAlerts = await prisma.catalogChange.count();

    const actualResult = await refresh.checkProviderPrices("openrouter");

    expect(actualResult).toEqual({ checked: 1, diffsRecorded: 0, alerted: 0 });
    expect(await prisma.modelPriceDiff.findMany()).toEqual([expectedDiff]);
    expect(expectedAlerts).toBeGreaterThan(0);
    expect(await prisma.catalogChange.count({ where: { entityId: model.id } })).toBe(expectedAlerts);
  });

  it("a run with different new prices updates the pending row and writes one new set of alert rows", async () => {
    const model = await createModel("vendor/rise");
    listAt({ "vendor/rise": { input: "0.0000003", output: STORED_OUTPUT } });
    await refresh.checkProviderPrices("openrouter");
    const firstDiff = await prisma.modelPriceDiff.findFirstOrThrow();
    const firstAlerts = await prisma.catalogChange.findMany({ where: { entityId: model.id } });
    listAt({ "vendor/rise": { input: "0.0000004", output: STORED_OUTPUT } });

    const actualResult = await refresh.checkProviderPrices("openrouter");

    expect(actualResult).toEqual({ checked: 1, diffsRecorded: 1, alerted: 1 });
    const actualDiffs = await prisma.modelPriceDiff.findMany();
    expect(actualDiffs.map((diff) => [diff.id, diff.status, diff.newInputPrice.toFixed(), diff.oldInputPrice.toFixed()])).toEqual([
      [firstDiff.id, "pending", "0.0000004", STORED_INPUT],
    ]);
    const actualAlerts = await prisma.catalogChange.findMany({ where: { entityId: model.id }, orderBy: { createdAt: "asc" } });
    expect(actualAlerts).toHaveLength(firstAlerts.length * 2);
    const newAlerts = actualAlerts.filter((alert) => !firstAlerts.some((first) => first.id === alert.id));
    expect(newAlerts.every((alert) => (alert.after as Record<string, unknown>).inputPrice === 0.0000004)).toBe(true);
    expect(await pricesOf(model.id)).toEqual([STORED_INPUT, STORED_OUTPUT, null]);
  });

  it("two runs at the same moment (their upserts held until both arrive) leave one pending row and one set of alert rows", async () => {
    const model = await createModel("vendor/rise");
    listAt({ "vendor/rise": { input: "0.0000003", output: STORED_OUTPUT } });
    holdCallersAtRecordPending(2);

    const actualResults = await Promise.all([refresh.checkProviderPrices("openrouter"), refresh.checkProviderPrices("openrouter")]);

    expect(actualResults.map((result) => result.diffsRecorded).sort()).toEqual([0, 1]);
    expect(await prisma.modelPriceDiff.count()).toBe(1);
    const alertReasons = (await prisma.catalogChange.findMany({ where: { entityId: model.id } })).map((alert) => alert.reason);
    expect(alertReasons.length).toBeGreaterThan(0);
    expect(new Set(alertReasons).size).toBe(alertReasons.length);
  });

  it("when the provider's prices go back to the stored ones, the job dismisses the pending diff (no admin) and writes nothing else", async () => {
    const model = await createModel("vendor/rise");
    listAt({ "vendor/rise": { input: "0.0000003", output: STORED_OUTPUT } });
    await refresh.checkProviderPrices("openrouter");
    const alertsBefore = await prisma.catalogChange.count();
    listAt({ "vendor/rise": { input: STORED_INPUT, output: STORED_OUTPUT } });

    const actualResult = await refresh.checkProviderPrices("openrouter");

    expect(actualResult).toEqual({ checked: 1, diffsRecorded: 0, alerted: 0 });
    const actualDiff = await prisma.modelPriceDiff.findFirstOrThrow();
    expect(actualDiff).toMatchObject({ status: "dismissed", decidedByAdminId: null });
    expect(actualDiff.decidedAt).not.toBeNull();
    expect(actualDiff.decidedReason).toContain("back to the stored prices");
    expect(await prisma.catalogChange.count()).toBe(alertsBefore);
    expect(await pricesOf(model.id)).toEqual([STORED_INPUT, STORED_OUTPUT, null]);
  });
  describe("D587: a price an admin dismissed stays quiet until it changes again", () => {
    const RISEN_INPUT = "0.0000003";
    const RISEN_AGAIN_INPUT = "0.0000004";

    /** An admin decides the model's pending diff (as the admin API does: status, admin, time, reason). */
    const decidePending = async (modelId: string, status: "applied" | "dismissed") => {
      await seedAdminRoles(prisma);
      const admin = await prisma.adminUser.create({ data: { email: `d587-${status}-${Date.now()}@example.com`, passwordHash: "not-a-real-hash", role: "operations" } });
      await prisma.modelPriceDiff.updateMany({
        where: { modelId, status: "pending" },
        data: { status, decidedByAdminId: admin.id, decidedAt: new Date(), decidedReason: `spec: ${status} (D587)` },
      });
    };
    const alertsOf = (modelId: string) => prisma.catalogChange.count({ where: { entityId: modelId } });

    it("after an admin dismissed a price, the next runs listing that same price record no pending diff and no alert", async () => {
      const model = await createModel("vendor/dismissed-587");
      listAt({ "vendor/dismissed-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      await decidePending(model.id, "dismissed");
      const expectedAlerts = await alertsOf(model.id);

      const actualFirst = await refresh.checkProviderPrices("openrouter");
      const actualSecond = await refresh.checkProviderPrices("openrouter");

      expect([actualFirst.diffsRecorded, actualSecond.diffsRecorded]).toEqual([0, 0]);
      expect(await prisma.modelPriceDiff.count({ where: { modelId: model.id, status: "pending" } })).toBe(0);
      expect(await alertsOf(model.id)).toBe(expectedAlerts);
      expect(await pricesOf(model.id)).toEqual([STORED_INPUT, STORED_OUTPUT, null]);
    });

    it("when the price changes again after the dismissal, the job records a pending diff and alerts again", async () => {
      const model = await createModel("vendor/moves-again-587");
      listAt({ "vendor/moves-again-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      await decidePending(model.id, "dismissed");
      const alertsBefore = await alertsOf(model.id);
      listAt({ "vendor/moves-again-587": { input: RISEN_AGAIN_INPUT, output: STORED_OUTPUT } });

      const actualResult = await refresh.checkProviderPrices("openrouter");

      expect(actualResult.diffsRecorded).toBe(1);
      const pending = await prisma.modelPriceDiff.findFirstOrThrow({ where: { modelId: model.id, status: "pending" } });
      expect(pending.newInputPrice.toFixed()).toBe(RISEN_AGAIN_INPUT);
      expect(await alertsOf(model.id)).toBeGreaterThan(alertsBefore);
    });

    it("a later apply ends the silence: a return to the price once dismissed is a change and is recorded", async () => {
      const model = await createModel("vendor/applied-later-587");
      listAt({ "vendor/applied-later-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      await decidePending(model.id, "dismissed");
      listAt({ "vendor/applied-later-587": { input: RISEN_AGAIN_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      await decidePending(model.id, "applied");
      await prisma.aiModel.update({ where: { id: model.id }, data: { inputPrice: RISEN_AGAIN_INPUT } });
      listAt({ "vendor/applied-later-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });

      const actualResult = await refresh.checkProviderPrices("openrouter");

      expect(actualResult.diffsRecorded).toBe(1);
      const pending = await prisma.modelPriceDiff.findFirstOrThrow({ where: { modelId: model.id, status: "pending" } });
      expect(pending.newInputPrice.toFixed()).toBe(RISEN_INPUT);
    });

    it("the job's own dismissal (prices back to the stored ones) does not silence that price", async () => {
      const model = await createModel("vendor/job-dismissed-587");
      listAt({ "vendor/job-dismissed-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      listAt({ "vendor/job-dismissed-587": { input: STORED_INPUT, output: STORED_OUTPUT } });
      await refresh.checkProviderPrices("openrouter");
      listAt({ "vendor/job-dismissed-587": { input: RISEN_INPUT, output: STORED_OUTPUT } });

      const actualResult = await refresh.checkProviderPrices("openrouter");

      expect(actualResult.diffsRecorded).toBe(1);
      expect(await prisma.modelPriceDiff.count({ where: { modelId: model.id, status: "pending" } })).toBe(1);
    });
  });
});
