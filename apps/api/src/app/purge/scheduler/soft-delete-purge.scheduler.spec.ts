import { Reflector } from "@nestjs/core";
import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import type { SoftDeletePurgeService } from "../service/soft-delete-purge.service";
import { SoftDeletePurgeScheduler } from "./soft-delete-purge.scheduler";
import { captureLogLines } from "../../../../test/capture-log-lines";

// RNX-127: the purge runs daily at 03:00 Asia/Jakarta and once at start-up (catch-up, not awaited, never rethrown).

describe("SoftDeletePurgeScheduler (RNX-127)", () => {
  afterEach(() => jest.restoreAllMocks());

  const schedulerWith = (purgeDueRows: jest.Mock): SoftDeletePurgeScheduler =>
    new SoftDeletePurgeScheduler({ purgeDueRows } as unknown as SoftDeletePurgeService);

  it("is scheduled every day at 03:00 in Asia/Jakarta (the @Cron metadata ScheduleModule reads)", () => {
    const actualOptions = new Reflector().get(SCHEDULE_CRON_OPTIONS, SoftDeletePurgeScheduler.prototype.purgeDueRows);

    expect(actualOptions).toEqual({ cronTime: "0 3 * * *", timeZone: "Asia/Jakarta" });
  });

  it("runs the purge with the current time", async () => {
    const mockPurge = jest.fn().mockResolvedValue([]);
    const before = Date.now();

    await schedulerWith(mockPurge).purgeDueRows();

    expect(mockPurge).toHaveBeenCalledTimes(1);
    const actualNow = (mockPurge.mock.calls[0] as [Date])[0];
    expect(actualNow.getTime()).toBeGreaterThanOrEqual(before);
    expect(actualNow.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("start-up is not blocked: the hook returns while the purge is still running, and the purge runs once", async () => {
    let finish: () => void = () => undefined;
    const mockPurge = jest.fn().mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));

    const actualReturn = schedulerWith(mockPurge).onApplicationBootstrap();

    expect(actualReturn).toBeUndefined();
    expect(mockPurge).toHaveBeenCalledTimes(1);
    finish();
  });

  it.each([
    ["rejects", () => jest.fn().mockRejectedValue(new RangeError("ana@example.test"))],
    [
      "throws",
      () =>
        jest.fn().mockImplementation(() => {
          throw new RangeError("ana@example.test");
        }),
    ],
  ])("when the catch-up %s, the hook still returns, nothing rejects and a log line names the error class only", async (_how, makeMock) => {
    const { lines } = captureLogLines();
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(() => schedulerWith(makeMock()).onApplicationBootstrap()).not.toThrow();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
    const failureLines = lines.filter((line) => line.includes("catch-up at start-up failed"));
    expect(failureLines).toHaveLength(1);
    expect(failureLines[0]).toContain("(RangeError)");
    expect(failureLines[0]).not.toContain("ana@example.test");
  });
});
