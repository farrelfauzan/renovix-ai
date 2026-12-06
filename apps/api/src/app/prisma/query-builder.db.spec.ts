import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "./prisma.service";
import { QueryBuilder } from "./query-builder";
import { createTestModule } from "../../../test/test-module";
import { resetDatabase } from "../../../test/test-database";
import { createUser } from "../../../test/factories";

const MINUTE = 60_000;

// RNX-143: the query builder on the test database: the required scope, optional conditions, the page shape, the
// default filter for soft-deleted rows and an open transaction.
describe("RNX-143: QueryBuilder (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({}));
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  const base = new Date("2026-11-10T12:00:00.000Z");

  /** A usage_logs row of `userId` for `model`, created `minute` minutes after the base time. */
  const createLog = (userId: string, minute: number, model = "fake/model-a") =>
    prisma.usageLog.create({
      data: {
        userId, model, inputTokens: 1, outputTokens: 1, cost: "0", latencyMs: 1, provider: "fake",
        createdAt: new Date(base.getTime() + minute * MINUTE),
      },
    });

  /** The ids of rows, in order. */
  const idsOf = (rows: { id: string }[]): string[] => rows.map((row) => row.id);

  describe("the required scope", () => {
    /** A delegate that records every call, to show no query runs. */
    const recordingDelegate = () => {
      const delegate = { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) };
      return { delegate, asUsageLog: delegate as unknown as PrismaService["usageLog"] };
    };

    it.each([
      ["undefined", undefined],
      ["null", null],
      ["an empty string", ""],
      // Review of #324: Prisma drops a nested undefined, so a filter object would match every user's rows.
      ["a filter object with an undefined value", { equals: undefined }],
      ["a filter object with a value", { equals: "user-1" }],
    ])("a scope value that is %s throws, naming the key, and no query runs", (_label, missing) => {
      const { delegate, asUsageLog } = recordingDelegate();

      const actual = () => QueryBuilder.of(asUsageLog, { scope: { userId: missing as unknown as string } });

      expect(actual).toThrow('QueryBuilder: the required scope "userId" is missing or not a plain value (undefined, null, empty or an object).');
      expect(delegate.findMany).not.toHaveBeenCalled();
      expect(delegate.count).not.toHaveBeenCalled();
    });

    it("a relation filter as a scope value throws, and no query runs", () => {
      const { delegate, asUsageLog } = recordingDelegate();

      const actual = () => QueryBuilder.of(asUsageLog, { scope: { user: { id: undefined } } as unknown as { userId: string } });

      expect(actual).toThrow('QueryBuilder: the required scope "user" is missing or not a plain value (undefined, null, empty or an object).');
      expect(delegate.findMany).not.toHaveBeenCalled();
    });

    it("a scope with no key throws, and no query runs", () => {
      const { delegate, asUsageLog } = recordingDelegate();

      const actual = () => QueryBuilder.of(asUsageLog, { scope: {} });

      expect(actual).toThrow('QueryBuilder: the scope has no key; a query of every row passes { scope: "none" }.');
      expect(delegate.findMany).not.toHaveBeenCalled();
    });

    it("a missing scope value among present ones still throws, and the message holds no value", () => {
      const { asUsageLog } = recordingDelegate();

      const actual = () => QueryBuilder.of(asUsageLog, { scope: { model: "secret-model", userId: undefined as unknown as string } });

      expect(actual).toThrow(/"userId"/);
      expect(actual).not.toThrow(/secret-model/);
    });

    it("the scope keeps every other user's rows out of findAll, count and paginate", async () => {
      const alice = await createUser(prisma);
      const bob = await createUser(prisma);
      const aliceLog = await createLog(alice.id, 0);
      await createLog(bob.id, 1);
      const query = () => QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } });

      expect(idsOf(await query().findAll())).toEqual([aliceLog.id]);
      expect(await query().count()).toBe(1);
      expect(await query().paginate({ limit: 10, offset: 0 })).toMatchObject({ total: 1, data: [{ id: aliceLog.id }] });
    });

    it('the explicit { scope: "none" } reads every row', async () => {
      const alice = await createUser(prisma);
      const bob = await createUser(prisma);
      const aliceLog = await createLog(alice.id, 0);
      const bobLog = await createLog(bob.id, 1);

      const actual = await QueryBuilder.of(prisma.usageLog, { scope: "none" }).orderBy({ createdAt: "asc" }).findAll();

      expect(idsOf(actual)).toEqual([aliceLog.id, bobLog.id]);
    });
  });

  describe("conditions", () => {
    it("a falsy condition (undefined, null, false, empty string) adds nothing", async () => {
      const alice = await createUser(prisma);
      const bob = await createUser(prisma);
      const first = await createLog(alice.id, 0, "fake/model-a");
      const second = await createLog(alice.id, 1, "fake/model-b");
      await createLog(bob.id, 2);
      const emptyModel = "";

      const actual = await QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } })
        .where(undefined)
        .where(null)
        .where(false)
        .where(emptyModel && { model: emptyModel })
        .orderBy({ createdAt: "asc" })
        .findAll();

      expect(idsOf(actual)).toEqual([first.id, second.id]);
    });

    it("two conditions on one column both apply (createdAt at or after and at or before)", async () => {
      const alice = await createUser(prisma);
      await createLog(alice.id, 0);
      const inside = await createLog(alice.id, 2);
      await createLog(alice.id, 4);

      const query = () =>
        QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } })
          .where({ createdAt: { gte: new Date(base.getTime() + MINUTE) } })
          .where({ createdAt: { lte: new Date(base.getTime() + 3 * MINUTE) } });

      expect(idsOf(await query().findAll())).toEqual([inside.id]);
      expect(await query().count()).toBe(1);
    });

    it('two conditions on one column both apply with { scope: "none" } too', async () => {
      const alice = await createUser(prisma);
      await createLog(alice.id, 0);
      const inside = await createLog(alice.id, 2);
      await createLog(alice.id, 4);

      const actual = await QueryBuilder.of(prisma.usageLog, { scope: "none" })
        .where({ createdAt: { gt: new Date(base.getTime() + MINUTE) } })
        .where({ createdAt: { lt: new Date(base.getTime() + 3 * MINUTE) } })
        .findAll();

      expect(idsOf(actual)).toEqual([inside.id]);
    });
  });

  describe("paginate", () => {
    it("7 rows, limit 3: data, total, limit and offset at the first (0), a middle (3) and the last (6) page", async () => {
      const alice = await createUser(prisma);
      const bob = await createUser(prisma);
      const rows = [];
      for (let minute = 0; minute < 7; minute++) rows.push(await createLog(alice.id, minute));
      await createLog(bob.id, 10);
      const oldestFirst = idsOf(rows);
      const page = (offset: number) =>
        QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } }).orderBy({ createdAt: "asc" }).paginate({ limit: 3, offset });

      const actualFirst = await page(0);
      const actualMiddle = await page(3);
      const actualLast = await page(6);

      expect({ ...actualFirst, data: idsOf(actualFirst.data) }).toEqual({ data: oldestFirst.slice(0, 3), total: 7, limit: 3, offset: 0 });
      expect({ ...actualMiddle, data: idsOf(actualMiddle.data) }).toEqual({ data: oldestFirst.slice(3, 6), total: 7, limit: 3, offset: 3 });
      expect({ ...actualLast, data: idsOf(actualLast.data) }).toEqual({ data: oldestFirst.slice(6), total: 7, limit: 3, offset: 6 });
    });

    it("an offset past the last row: no rows, the total of every matching row", async () => {
      const alice = await createUser(prisma);
      await createLog(alice.id, 0);

      const actual = await QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } }).paginate({ limit: 3, offset: 3 });

      expect(actual).toEqual({ data: [], total: 1, limit: 3, offset: 3 });
    });

    it("select returns only the selected fields", async () => {
      const alice = await createUser(prisma);
      const log = await createLog(alice.id, 0);

      const actual = await QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } })
        .select({ id: true, model: true })
        .paginate({ limit: 1, offset: 0 });

      expect(actual.data).toEqual([{ id: log.id, model: "fake/model-a" }]);
    });
  });

  it("a soft-deleted conversation is not returned by findAll, count or paginate", async () => {
    const alice = await createUser(prisma);
    const live = await prisma.conversation.create({ data: { userId: alice.id, model: "m" } });
    await prisma.conversation.create({ data: { userId: alice.id, model: "m", deletedAt: new Date(), deletedById: alice.id } });
    const query = () => QueryBuilder.of(prisma.conversation, { scope: { userId: alice.id } });
    const unscoped = () => QueryBuilder.of(prisma.conversation, { scope: "none" }).where({ model: "m" }).where({ userId: alice.id });

    expect(idsOf(await query().findAll())).toEqual([live.id]);
    expect(await query().count()).toBe(1);
    expect(await query().paginate({ limit: 10, offset: 0 })).toMatchObject({ total: 1, data: [{ id: live.id }] });
    expect(idsOf(await unscoped().findAll())).toEqual([live.id]);
    expect(await prisma.conversation.count({ where: { deletedAt: { not: null } } })).toBe(1);
  });

  it("a builder made from a transaction's delegate joins it: it sees the transaction's rows before commit, others do not", async () => {
    const alice = await createUser(prisma);

    const seen = await prisma.$transaction(async (tx) => {
      const written = await tx.usageLog.create({
        data: { userId: alice.id, model: "fake/model-a", inputTokens: 1, outputTokens: 1, cost: "0", latencyMs: 1, provider: "fake" },
      });
      const inside = await QueryBuilder.of(tx.usageLog, { scope: { userId: alice.id } }).paginate({ limit: 10, offset: 0 });
      const outside = await QueryBuilder.of(prisma.usageLog, { scope: { userId: alice.id } }).count();
      return { writtenId: written.id, inside, outside };
    });

    expect(seen.inside).toMatchObject({ total: 1, data: [{ id: seen.writtenId }] });
    expect(seen.outside).toBe(0);
  });
});
