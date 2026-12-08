import { Injectable, Logger } from "@nestjs/common";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { ProviderRouter } from "../../providers/provider-router";
import { PROVIDER_HEALTH_DEFAULT_INTERVAL_MINUTES } from "../config/provider-health-default-interval-minutes";
import { ProviderRepository } from "../repository/provider.repository";
import type { ProviderHealthCandidate } from "../types/provider-health-candidate";
import { PROVIDER_TEST_RESULT } from "../config/provider-test-result";
import { PROVIDER_KEY_UNREADABLE } from "../config/provider-key-unreadable";

const MINUTE_MS = 60_000;
const NOT_STORED = " (not stored: the provider changed during the check)";

/**
 * RNX-432: the provider health check. Each active provider whose last test is older than `providerHealthIntervalMinutes`
 * (not set: 60) gets the manual test's one minimal request (ProviderRouter.testConnection, with its oldest active
 * model's slug; a provider without an active model is not tested), and its result and time are stored as the manual
 * test stores them, without an audit row (no admin acted). D332: it only reports. testConnection never reaches the
 * circuit breaker, and nothing here changes a provider's status or its routing. RNX-433: a stored key that no longer opens
 * is stored as a failed test with that reason, so the provider is due again only after the interval.
 */
@Injectable()
export class ProviderHealthService {
  private readonly logger = new Logger(ProviderHealthService.name);

  constructor(
    private readonly providers: ProviderRepository,
    private readonly router: ProviderRouter,
    private readonly settings: PlatformSettingsService,
  ) {}

  /** Tests every provider that is due, one after another. */
  async checkDueProviders(): Promise<void> {
    const intervalMinutes = (await this.settings.getSetting("providerHealthIntervalMinutes")) ?? PROVIDER_HEALTH_DEFAULT_INTERVAL_MINUTES;
    const due = await this.providers.findDueForHealthCheck(new Date(Date.now() - intervalMinutes * MINUTE_MS));
    for (const candidate of due) await this.checkCandidate(candidate);
  }

  /** One provider's check; an unexpected error is logged by name and the next provider goes on. */
  private async checkCandidate(candidate: ProviderHealthCandidate): Promise<void> {
    try {
      await this.checkProvider(candidate);
    } catch (err) {
      const errorName = err instanceof Error ? err.name : "unknown error";
      this.logger.warn(`[providerHealth] provider=${candidate.id} not checked (${errorName})`);
    }
  }

  /**
   * Sends the test request with the provider's decrypted key and stores the result if the provider has not changed since
   * it was read (the manual test's version check); a provider changed or deleted meanwhile is skipped. Never logs the key.
   */
  private async checkProvider({ id, slug }: ProviderHealthCandidate): Promise<void> {
    const connection = await this.providers.findHealthConnection(id);
    if (!connection) return;
    if (connection.apiKey === null) return this.recordUnreadableKey(id, connection.updatedAt);
    const { isSuccessful, reason } = await this.router.testConnection({ baseUrl: connection.baseUrl, apiKey: connection.apiKey, slug });
    const result = isSuccessful ? PROVIDER_TEST_RESULT.success : (reason ?? PROVIDER_TEST_RESULT.failed);
    const stored = await this.providers.recordTest(id, { testedVersion: connection.updatedAt, testedAt: new Date(), result });
    this.logger.log(`[providerHealth] provider=${id} isSuccessful=${isSuccessful}${stored === 0 ? NOT_STORED : ""}`);
  }

  /**
   * RNX-433: a stored key that no longer opens is a failed check: its reason and time are stored with the same version check
   * (nothing is sent), and one warning names the provider only, never the key or its ciphertext.
   */
  private async recordUnreadableKey(id: string, testedVersion: Date): Promise<void> {
    const stored = await this.providers.recordTest(id, { testedVersion, testedAt: new Date(), result: PROVIDER_KEY_UNREADABLE });
    this.logger.warn(`[providerHealth] provider=${id} isSuccessful=false (the stored key can't be decrypted)${stored === 0 ? NOT_STORED : ""}`);
  }
}
