import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { areSchedulersEnabled } from "../../../common/utils/are-schedulers-enabled";
import { WeeklyFreeResetService } from "../service/weekly-free-reset.service";

/**
 * RNX-321: every Monday at 00:00 Asia/Jakarta, the weekly reset of the free allowance. Safe on several instances: each
 * wallet is reset under its row lock and once per ISO week (WeeklyFreeResetService). RNX-381: and once at API start-up, so a
 * Monday 00:00 the API missed (it was down) is caught up; a week already reset is skipped wallet by wallet by the same check.
 */
@Injectable()
export class WeeklyFreeResetScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(WeeklyFreeResetScheduler.name);

  constructor(private readonly weeklyFreeReset: WeeklyFreeResetService) {}

  /** Runs the reset for the current week and logs how many wallets this instance reset. */
  @Cron("0 0 * * 1", { timeZone: "Asia/Jakarta" })
  async resetWeeklyFreeWallets(): Promise<void> {
    const written = await this.weeklyFreeReset.resetWeeklyFreeWallets(new Date());
    this.logger.log(`Weekly free reset: ${written} wallet(s) reset by this instance`);
  }

  /**
   * RNX-381: starts the reset for the current week and returns at once, so start-up is not held back by it (it is not
   * awaited); a failure is logged by its error name (no message, which could carry row values) and never stops the API.
   * RNX-406: skipped when SCHEDULERS_ENABLED=false (a web task).
   */
  onApplicationBootstrap(): void {
    if (!areSchedulersEnabled()) return;
    void this.catchUpCurrentWeek();
  }

  /** Runs the reset once for the current week; an error (a throw or a rejection) is logged, never rethrown. */
  private async catchUpCurrentWeek(): Promise<void> {
    try {
      await this.resetWeeklyFreeWallets();
    } catch (err) {
      const errorName = err instanceof Error ? err.name : "unknown error";
      this.logger.error(`Weekly free reset catch-up at start-up failed (${errorName})`);
    }
  }
}
