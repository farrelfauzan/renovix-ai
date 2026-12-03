import { TestingModule } from "@nestjs/testing";
import { ReminderScheduler } from "./reminder.scheduler";
import { ReminderService } from "../service/reminder.service";
import { ReminderRepository } from "../repository/reminder.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { captureLogLines } from "../../../../test/capture-log-lines";

// RNX-298: the scheduler's tick against a real Postgres through Prisma 7 and the pg adapter, with a table taken away.
// The error is the real one, not a hand-built one: with the pg adapter the missing table's name is at
// `meta.driverAdapterError.cause.table`, not at `meta.table`. The table is renamed, not dropped, so it can be put
// back with its indexes and foreign keys; to Postgres and Prisma a query on the old name fails the same way
// (relation does not exist, P2021). Real ReminderScheduler, ReminderService and ReminderRepository; their other
// collaborators are never reached. AgentToolService loads ESM-only packages and is stubbed.
jest.mock("../../agent/service/agent-tool.service", () => ({ AgentToolService: class {} }));

const WARNING = "Reminders table not found. Skipping scheduler";
const AWAY_SUFFIX = "_rnx298_away";

describe("RNX-298: the scheduler's tick when a table is missing (test database, real Prisma error)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let scheduler: ReminderScheduler;
  let tableAway: string | undefined;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({}));
    const reminderService = new ReminderService(moduleRef.get(ReminderRepository), {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    scheduler = new ReminderScheduler(reminderService, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tableAway) await prisma.$executeRawUnsafe(`ALTER TABLE "public"."${tableAway}${AWAY_SUFFIX}" RENAME TO "${tableAway}"`);
    tableAway = undefined;
  });

  afterAll(() => moduleRef?.close());

  const takeAway = async (table: "reminders" | "channels") => {
    await prisma.$executeRawUnsafe(`ALTER TABLE "public"."${table}" RENAME TO "${table}${AWAY_SUFFIX}"`);
    tableAway = table;
  };

  it("AC1: the reminders table is missing: the warning once, no scheduler error", async () => {
    await takeAway("reminders");
    const { lines } = captureLogLines();

    await expect(scheduler.processReminders()).resolves.toBeUndefined();

    expect(lines.filter((line) => line.includes(WARNING))).toHaveLength(1);
    expect(lines.filter((line) => line.includes("Scheduler error"))).toEqual([]);
  });

  it("AC2: another table is missing: a scheduler error as before, no warning", async () => {
    await takeAway("channels");
    const { lines } = captureLogLines();

    await expect(scheduler.processReminders()).resolves.toBeUndefined();

    expect(lines.filter((line) => line.includes("Scheduler error"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes(WARNING))).toEqual([]);
  });

  it("the table is back afterwards: a tick logs neither line", async () => {
    const { lines } = captureLogLines();

    await expect(scheduler.processReminders()).resolves.toBeUndefined();

    expect(lines.filter((line) => line.includes(WARNING) || line.includes("Scheduler error"))).toEqual([]);
  });
});
