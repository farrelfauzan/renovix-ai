import { Injectable, Logger } from "@nestjs/common";
import { AppConfigRepository } from "../../config/repository/app-config.repository";
import { formatUtcDay } from "../utils/format-utc-day";

/**
 * RNX-392: deletes the web search counts of earlier UTC days (a count is only read on its own day, RNX-140). Today's
 * rows are never touched, so a live user's count is never reset. Safe on several API instances at once: the delete is
 * idempotent (a row one instance deleted is simply not there for the next), so there is no lock.
 */
@Injectable()
export class WebSearchUsageExpiryService {
  private readonly logger = new Logger(WebSearchUsageExpiryService.name);

  constructor(private readonly appConfig: AppConfigRepository) {}

  /**
   * Deletes every usage row dated before the UTC day of `now`, logs one line with the rows deleted and the rows left
   * alone because their key has no valid date (counts only, never a key or an id), and returns both counts.
   */
  async expireOldUsage(now: Date): Promise<{ deleted: number; skipped: number }> {
    const deleted = await this.appConfig.deleteWebSearchUsageBefore(formatUtcDay(now));
    const skipped = await this.appConfig.countWebSearchUsageWithoutValidDate();
    this.logger.log(`Web search usage expiry: deleted=${deleted} skipped=${skipped}`);
    return { deleted, skipped };
  }
}
