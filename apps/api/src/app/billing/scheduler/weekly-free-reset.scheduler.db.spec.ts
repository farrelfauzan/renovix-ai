import { TestingModule } from "@nestjs/testing";
import { Prisma } from "@generated/prisma/client.js";
import type { CreditWallet } from "@generated/prisma/client.js";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { PrismaService } from "../../prisma/prisma.service";
import { CreditLedgerService } from "../service/credit-ledger.service";
import { WeeklyFreeResetService } from "../service/weekly-free-reset.service";
import { WeeklyFreeResetScheduler } from "./weekly-free-reset.scheduler";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser } from "../../../../test/factories";
import { fundWeeklyFreeWallet } from "../../../../test/fund-weekly-free-wallet";
import { assertCreditLedgerInvariants } from "../../../../test/credit-ledger-invariants";
import { captureLogLines } from "../../../../test/capture-log-lines";

// RNX-381: at API start-up the billing scheduler's onApplicationBootstrap runs RNX-321's reset once for the current
// Asia/Jakarta week; the service's per-wallet key check is the "already ran" check. Amounts are example values.

const ALLOWANCE_SETTING = "weeklyFreeAllowanceCredits";
/** Tuesday 2026-12-01 10:00 WIB: the Monday 2026-11-30 00:00 run (ISO week 2026-W49) was missed. */
const TUESDAY = new Date("2026-12-01T10:00:00+07:00");
const WEEK_KEY = "weekly_reset:2026-W49";
const WALLETS = 10;
/** Only Date is faked, so the database driver's timers and the event loop run for real. */
const REAL_CLOCK_EXCEPT_DATE = [
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "setImmediate",
  "clearImmediate",
  "nextTick",
  "queueMicrotask",
  "performance",
  "hrtime",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "requestIdleCallback",
  "cancelIdleCallback",
] as const;

describe("RNX-381: weekly free reset catch-up at start-up (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let scheduler: WeeklyFreeResetScheduler;
  let service: WeeklyFreeResetService;
  let userId: string;

  const providers = [WeeklyFreeResetScheduler, WeeklyFreeResetService, CreditLedgerService, PlatformSettingsService];

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers }));
    scheduler = moduleRef.get(WeeklyFreeResetScheduler);
    service = moduleRef.get(WeeklyFreeResetService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    userId = (await createUser(prisma)).id;
    jest.useFakeTimers({ now: TUESDAY, doNotFake: [...REAL_CLOCK_EXCEPT_DATE] });
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await assertCreditLedgerInvariants(prisma);
  });

  afterAll(() => moduleRef?.close());

  const setAllowance = (value: number) =>
    prisma.platformSetting.upsert({ where: { name: ALLOWANCE_SETTING }, create: { name: ALLOWANCE_SETTING, value }, update: { value } });

  const walletOf = async (ownerId: string, wallet: CreditWallet) => {
    const account = await prisma.creditAccount.findUnique({ where: { userId_wallet: { userId: ownerId, wallet } } });
    return account && { balance: account.balance.toFixed(6), held: account.held.toFixed(6) };
  };

  /** The user's weekly_reset entries written by the job (week keys only), as [amount, balanceAfter, idempotencyKey]. */
  const resetEntriesOf = async (ownerId: string) => {
    const rows = await prisma.creditLedgerEntry.findMany({
      where: { account: { userId: ownerId }, type: "weekly_reset", idempotencyKey: { startsWith: "weekly_reset:" } },
      orderBy: { seq: "asc" },
    });
    return rows.map((e) => [e.amount.toFixed(6), e.balanceAfter.toFixed(6), e.idempotencyKey]);
  };

  /** Runs the start-up hook of `target` (the hook itself, not the service) and waits for the work it started. */
  const startUp = async (target: WeeklyFreeResetScheduler, targetService: WeeklyFreeResetService): Promise<void> => {
    const reset = jest.spyOn(targetService, "resetWeeklyFreeWallets");
    target.onApplicationBootstrap();
    await Promise.allSettled(reset.mock.results.map((result) => result.value as Promise<number>));
    await new Promise((resolve) => setImmediate(resolve));
  };

  it("AC1: the Monday run was missed, the API starts on Tuesday: each active user's free wallet is reset once for this week", async () => {
    await setAllowance(2);
    const second = await createUser(prisma);
    await fundWeeklyFreeWallet(prisma, userId, "0.5");

    await startUp(scheduler, service);

    expect(await resetEntriesOf(userId)).toEqual([["1.500000", "2.000000", WEEK_KEY]]);
    expect(await resetEntriesOf(second.id)).toEqual([["2.000000", "2.000000", WEEK_KEY]]);
    expect(await walletOf(userId, "weekly_free")).toEqual({ balance: "2.000000", held: "0.000000" });
    expect(await walletOf(second.id, "weekly_free")).toEqual({ balance: "2.000000", held: "0.000000" });
  });

  it("AC2: the cron already ran this week and the API restarts: nothing new is written, even after credits were spent", async () => {
    await setAllowance(2);
    await fundWeeklyFreeWallet(prisma, userId, "0.5");
    jest.setSystemTime(new Date("2026-11-30T00:00:00+07:00"));
    await scheduler.resetWeeklyFreeWallets();
    await moduleRef.get(CreditLedgerService).appendEntry({
      owner: { userId },
      wallet: "weekly_free",
      type: "adjustment",
      reference: "spent-after-reset",
      amount: new Prisma.Decimal("-0.8"),
      memberUserId: userId,
      idempotencyKey: "adjustment:spent-after-reset",
    });
    jest.setSystemTime(TUESDAY);
    const before = await prisma.creditLedgerEntry.count();

    await startUp(scheduler, service);

    expect(await prisma.creditLedgerEntry.count()).toBe(before);
    expect(await resetEntriesOf(userId)).toEqual([["1.500000", "2.000000", WEEK_KEY]]);
    expect(await walletOf(userId, "weekly_free")).toEqual({ balance: "1.200000", held: "0.000000" });
  });

  it("AC3: two instances start at the same time after a missed Monday: each wallet has exactly one weekly_reset entry for the week", async () => {
    const other = await createTestModule({ providers });
    try {
      await setAllowance(2);
      const userIds = [userId];
      for (let i = 1; i < WALLETS; i++) userIds.push((await createUser(prisma)).id);
      const otherScheduler = other.moduleRef.get(WeeklyFreeResetScheduler);
      const otherService = other.moduleRef.get(WeeklyFreeResetService);

      await Promise.all([startUp(scheduler, service), startUp(otherScheduler, otherService)]);

      for (const id of userIds) expect(await resetEntriesOf(id)).toEqual([["2.000000", "2.000000", WEEK_KEY]]);
      expect(await assertCreditLedgerInvariants(prisma)).toBe(WALLETS);
    } finally {
      await other.moduleRef.close();
    }
  });

  it("Nest runs the hook on app init: initialising the module resets the wallets", async () => {
    await setAllowance(2);
    const reset = jest.spyOn(service, "resetWeeklyFreeWallets");
    captureLogLines();

    await moduleRef.init();
    await Promise.allSettled(reset.mock.results.map((result) => result.value as Promise<number>));

    expect(reset).toHaveBeenCalledTimes(1);
    expect(await resetEntriesOf(userId)).toEqual([["2.000000", "2.000000", WEEK_KEY]]);
  });

  it("start-up is not blocked: the hook returns while a slow reset is still running", async () => {
    let finishReset: (written: number) => void = () => undefined;
    jest.spyOn(service, "resetWeeklyFreeWallets").mockReturnValue(new Promise<number>((resolve) => (finishReset = resolve)));
    const { lines } = captureLogLines();

    const actualReturn = scheduler.onApplicationBootstrap();

    expect(actualReturn).toBeUndefined();
    expect(lines.filter((line) => line.includes("reset by this instance"))).toHaveLength(0);
    finishReset(4);
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines.filter((line) => line.includes("4 wallet(s) reset by this instance"))).toHaveLength(1);
  });

  it.each([
    ["rejects", () => jest.spyOn(WeeklyFreeResetService.prototype, "resetWeeklyFreeWallets").mockRejectedValue(new RangeError("database is down"))],
    [
      "throws",
      () =>
        jest.spyOn(WeeklyFreeResetService.prototype, "resetWeeklyFreeWallets").mockImplementation(() => {
          throw new RangeError("database is down");
        }),
    ],
  ])("AC4: when the catch-up %s, the hook still returns, nothing rejects and a log line names the failure", async (_how, plant) => {
    plant();
    const { lines } = captureLogLines();
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(() => scheduler.onApplicationBootstrap()).not.toThrow();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
    const failureLines = lines.filter((line) => line.includes("catch-up at start-up failed"));
    expect(failureLines).toHaveLength(1);
    expect(failureLines[0]).toContain("(RangeError)");
    expect(failureLines[0]).not.toContain("database is down");
    expect(failureLines[0]).not.toContain(userId);
  });
});
