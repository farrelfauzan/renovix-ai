import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { WebSearchUsageExpiryService } from "../service/web-search-usage-expiry.service";

/**
 * RNX-392: every day at 08:00 Asia/Jakarta (an hour after the UTC day turns at 07:00, and clear of the 02:00 price refresh
 * and the 03:00 purge), the delete of web search counts dated before today. Not run at start-up: a missed day is caught
 * up by the next run, and an old count is never read.
 */
@Injectable()
export class WebSearchUsageExpiryScheduler {
  constructor(private readonly expiry: WebSearchUsageExpiryService) {}

  /** Runs the expiry with the current time (the service logs the counts). */
  @Cron("0 8 * * *", { timeZone: "Asia/Jakarta" })
  async expireOldUsage(): Promise<void> {
    await this.expiry.expireOldUsage(new Date());
  }
}
