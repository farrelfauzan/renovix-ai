import { TestingModule } from "@nestjs/testing";
import { Decimal } from "@prisma/client/runtime/client";
import { UsageService } from "./usage.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser } from "../../../../test/factories";

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 50;

// RNX-142: UsageService on the test database, written before its queries moved into a repository and unchanged
// after it: the usage_logs row it writes, and the user's list with its filters, pagination and total.
describe("UsageService (test database, RNX-142)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: UsageService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [UsageService] }));
    service = moduleRef.get(UsageService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  const base = new Date("2026-11-10T12:00:00.000Z");

  /** A usage_logs row of `userId` for `model`, created `dayOffset` days after the base date. */
  const createLog = (userId: string, model: string, dayOffset: number) =>
    prisma.usageLog.create({
      data: {
        userId, model, inputTokens: 10, outputTokens: 5, cost: "0.000100", latencyMs: 100, provider: "fake",
        createdAt: new Date(base.getTime() + dayOffset * DAY),
      },
    });

  /** The ids of the listed rows, in the order they were returned. */
  const idsOf = (result: { logs: { id: string }[] }): string[] => result.logs.map((log) => log.id);

  describe("logUsage", () => {
    it("writes one usage_logs row with every field given", async () => {
      const user = await createUser(prisma);

      await service.logUsage({
        userId: user.id, model: "fake/model-a", inputTokens: 120, outputTokens: 30, cost: new Decimal("0.004500"), latencyMs: 812, provider: "fake",
      });

      const actualRows = await prisma.usageLog.findMany();
      expect(actualRows).toHaveLength(1);
      expect(actualRows[0]).toMatchObject({ userId: user.id, model: "fake/model-a", inputTokens: 120, outputTokens: 30, latencyMs: 812, provider: "fake" });
      expect(actualRows[0].cost.toString()).toBe("0.0045");
    });

    it("refuses a row for a user that does not exist (the error reaches the caller)", async () => {
      await expect(
        service.logUsage({ userId: "no-such-user", model: "fake/model-a", inputTokens: 1, outputTokens: 1, cost: new Decimal("0"), latencyMs: 1, provider: "fake" }),
      ).rejects.toThrow();
      expect(await prisma.usageLog.count()).toBe(0);
    });
  });

  describe("getUsageByUser", () => {
    it("lists only the user's rows, newest first, with their total", async () => {
      const user = await createUser(prisma);
      const other = await createUser(prisma);
      const oldest = await createLog(user.id, "fake/model-a", 0);
      const newest = await createLog(user.id, "fake/model-b", 2);
      const middle = await createLog(user.id, "fake/model-a", 1);
      await createLog(other.id, "fake/model-a", 3);

      const actual = await service.getUsageByUser(user.id);

      expect(idsOf(actual)).toEqual([newest.id, middle.id, oldest.id]);
      expect(actual.total).toBe(3);
    });

    it("an unknown user gets an empty list and a total of 0", async () => {
      const user = await createUser(prisma);
      await createLog(user.id, "fake/model-a", 0);

      expect(await service.getUsageByUser("no-such-user")).toEqual({ logs: [], total: 0 });
    });

    // RNX-143 AC2: a missing user id is a missing required scope, so the list fails instead of returning every row.
    it.each([
      ["undefined", undefined],
      ["null", null],
      ["an empty string", ""],
    ])("RNX-143: a user id that is %s fails; no row of any user is returned", async (_label, missingUserId) => {
      const user = await createUser(prisma);
      const other = await createUser(prisma);
      await createLog(user.id, "fake/model-a", 0);
      await createLog(other.id, "fake/model-a", 1);

      const actual = service.getUsageByUser(missingUserId as unknown as string);

      await expect(actual).rejects.toThrow(/userId/);
    });

    it("RNX-143: an empty model filter adds no condition: every row of the user", async () => {
      const user = await createUser(prisma);
      const modelA = await createLog(user.id, "fake/model-a", 0);
      const modelB = await createLog(user.id, "fake/model-b", 1);

      const actual = await service.getUsageByUser(user.id, { model: "" });

      expect(idsOf(actual)).toEqual([modelB.id, modelA.id]);
      expect(actual.total).toBe(2);
    });

    it("model filter: only rows of that model, and the total counts only them", async () => {
      const user = await createUser(prisma);
      const modelA = await createLog(user.id, "fake/model-a", 0);
      await createLog(user.id, "fake/model-b", 1);

      const actual = await service.getUsageByUser(user.id, { model: "fake/model-a" });

      expect(idsOf(actual)).toEqual([modelA.id]);
      expect(actual.total).toBe(1);
    });

    it("startDate filter: rows created at or after it (inclusive)", async () => {
      const user = await createUser(prisma);
      await createLog(user.id, "fake/model-a", 0);
      const atStart = await createLog(user.id, "fake/model-a", 1);
      const after = await createLog(user.id, "fake/model-a", 2);

      const actual = await service.getUsageByUser(user.id, { startDate: new Date(base.getTime() + DAY) });

      expect(idsOf(actual)).toEqual([after.id, atStart.id]);
      expect(actual.total).toBe(2);
    });

    it("endDate filter: rows created at or before it (inclusive)", async () => {
      const user = await createUser(prisma);
      const before = await createLog(user.id, "fake/model-a", 0);
      const atEnd = await createLog(user.id, "fake/model-a", 1);
      await createLog(user.id, "fake/model-a", 2);

      const actual = await service.getUsageByUser(user.id, { endDate: new Date(base.getTime() + DAY) });

      expect(idsOf(actual)).toEqual([atEnd.id, before.id]);
      expect(actual.total).toBe(2);
    });

    it("startDate, endDate and model together: rows inside the range of that model", async () => {
      const user = await createUser(prisma);
      await createLog(user.id, "fake/model-a", 0);
      const inside = await createLog(user.id, "fake/model-a", 1);
      await createLog(user.id, "fake/model-b", 1);
      await createLog(user.id, "fake/model-a", 3);

      const actual = await service.getUsageByUser(user.id, {
        model: "fake/model-a", startDate: new Date(base.getTime() + DAY / 2), endDate: new Date(base.getTime() + 2 * DAY),
      });

      expect(idsOf(actual)).toEqual([inside.id]);
      expect(actual.total).toBe(1);
    });

    it("limit and offset page through the rows; the total counts every matching row", async () => {
      const user = await createUser(prisma);
      const rows = [];
      for (let day = 0; day < 5; day++) rows.push(await createLog(user.id, "fake/model-a", day));
      const newestFirst = [...rows].reverse().map((row) => row.id);

      const actualFirstPage = await service.getUsageByUser(user.id, { limit: 2 });
      const actualSecondPage = await service.getUsageByUser(user.id, { limit: 2, offset: 2 });
      const actualOffsetOnly = await service.getUsageByUser(user.id, { offset: 4 });

      expect(idsOf(actualFirstPage)).toEqual(newestFirst.slice(0, 2));
      expect(idsOf(actualSecondPage)).toEqual(newestFirst.slice(2, 4));
      expect(idsOf(actualOffsetOnly)).toEqual(newestFirst.slice(4));
      expect([actualFirstPage.total, actualSecondPage.total, actualOffsetOnly.total]).toEqual([5, 5, 5]);
    });

    it("without a limit a page holds 50 rows", async () => {
      const user = await createUser(prisma);
      await prisma.usageLog.createMany({
        data: Array.from({ length: DEFAULT_PAGE_SIZE + 3 }, (_, i) => ({
          userId: user.id, model: "fake/model-a", inputTokens: 1, outputTokens: 1, cost: "0", latencyMs: 1, provider: "fake",
          createdAt: new Date(base.getTime() + i * 1000),
        })),
      });

      const actual = await service.getUsageByUser(user.id);

      expect(actual.logs).toHaveLength(DEFAULT_PAGE_SIZE);
      expect(actual.total).toBe(DEFAULT_PAGE_SIZE + 3);
    });
  });
});
