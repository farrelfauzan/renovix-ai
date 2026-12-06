import { Reflector } from "@nestjs/core";
import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import type { WeeklyFreeResetService } from "../service/weekly-free-reset.service";
import { WeeklyFreeResetScheduler } from "./weekly-free-reset.scheduler";

// RNX-321: the cron runs every Monday at 00:00 Asia/Jakarta and only hands the current time to the service.

describe("WeeklyFreeResetScheduler (RNX-321)", () => {
  it("is scheduled every Monday at 00:00 in Asia/Jakarta (the @Cron metadata ScheduleModule reads)", () => {
    const actualOptions = new Reflector().get(SCHEDULE_CRON_OPTIONS, WeeklyFreeResetScheduler.prototype.resetWeeklyFreeWallets);

    expect(actualOptions).toEqual({ cronTime: "0 0 * * 1", timeZone: "Asia/Jakarta" });
  });

  it("runs the reset with the current time", async () => {
    const mockReset = jest.fn().mockResolvedValue(3);
    const scheduler = new WeeklyFreeResetScheduler({ resetWeeklyFreeWallets: mockReset } as unknown as WeeklyFreeResetService);
    const before = Date.now();

    await scheduler.resetWeeklyFreeWallets();

    expect(mockReset).toHaveBeenCalledTimes(1);
    const actualNow = (mockReset.mock.calls[0] as [Date])[0];
    expect(actualNow.getTime()).toBeGreaterThanOrEqual(before);
    expect(actualNow.getTime()).toBeLessThanOrEqual(Date.now());
  });

  // RNX-406: the start-up catch-up is skipped in a web task (SCHEDULERS_ENABLED=false).
  describe("start-up catch-up", () => {
    const originalFlag = process.env.SCHEDULERS_ENABLED;
    afterEach(() => {
      if (originalFlag === undefined) delete process.env.SCHEDULERS_ENABLED;
      else process.env.SCHEDULERS_ENABLED = originalFlag;
    });

    it.each([
      ["false", 0],
      ["true", 1],
      [undefined, 1],
    ])("AC2: with SCHEDULERS_ENABLED=%s the reset runs %i time(s) at start-up", async (inputFlag, expectedCalls) => {
      if (inputFlag === undefined) delete process.env.SCHEDULERS_ENABLED;
      else process.env.SCHEDULERS_ENABLED = inputFlag;
      const mockReset = jest.fn().mockResolvedValue(0);
      const scheduler = new WeeklyFreeResetScheduler({ resetWeeklyFreeWallets: mockReset } as unknown as WeeklyFreeResetService);

      scheduler.onApplicationBootstrap();
      await new Promise((resolve) => setImmediate(resolve));

      expect(mockReset).toHaveBeenCalledTimes(expectedCalls);
    });
  });
});
