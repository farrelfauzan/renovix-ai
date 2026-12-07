import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { ProviderHealthService } from "../service/provider-health.service";

/**
 * RNX-432: a tick every minute runs the provider health check (ProviderHealthService), which tests only the providers
 * that are due. A tick that finds the previous run still going is skipped, so runs never pile up. The flag is in this
 * process's memory: it holds in the one scheduler task (RNX-406); a second scheduler task would run its own checks.
 */
@Injectable()
export class ProviderHealthScheduler {
  private readonly logger = new Logger(ProviderHealthScheduler.name);
  private isRunning = false;

  constructor(private readonly health: ProviderHealthService) {}

  /** Runs the health check unless the previous run has not finished. */
  @Cron(CronExpression.EVERY_MINUTE)
  async checkProviderHealth(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn("[providerHealth] the previous run is still going; this tick is skipped");
      return;
    }
    this.isRunning = true;
    try {
      await this.health.checkDueProviders();
    } finally {
      this.isRunning = false;
    }
  }
}
