import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { errorName } from "../../../common/utils/error-name";
import { SoftDeletePurgeService } from "../service/soft-delete-purge.service";

/**
 * RNX-127: every day at 03:00 Asia/Jakarta, the purge of soft-deleted rows past the retention window, and once at API
 * start-up, because the job does not fire while the API is down. A run erases every row due at its start, so a missed
 * day is caught up by the next run. Safe on several instances (SoftDeletePurgeService).
 */
@Injectable()
export class SoftDeletePurgeScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(SoftDeletePurgeScheduler.name);

  constructor(private readonly purge: SoftDeletePurgeService) {}

  /** Runs the purge with the current time (the service logs the run's counts). */
  @Cron("0 3 * * *", { timeZone: "Asia/Jakarta" })
  async purgeDueRows(): Promise<void> {
    await this.purge.purgeDueRows(new Date());
  }

  /**
   * Starts a purge run and returns at once, so start-up is not held back by it (it is not awaited); a failure is logged
   * by its error name (no message, which could carry row values) and never stops the API.
   */
  onApplicationBootstrap(): void {
    void this.catchUpAtStartUp();
  }

  /** Runs the purge once; an error (a throw or a rejection) is logged, never rethrown. */
  private async catchUpAtStartUp(): Promise<void> {
    try {
      await this.purgeDueRows();
    } catch (err) {
      this.logger.error(`Soft-delete purge catch-up at start-up failed (${errorName(err)})`);
    }
  }
}
