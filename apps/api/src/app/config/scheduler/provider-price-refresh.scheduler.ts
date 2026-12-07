import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { ProviderRouter } from "../../providers/provider-router";
import { ProviderPriceRefreshService } from "../service/provider-price-refresh.service";

/**
 * The daily provider price refresh (RX-21): every day at 02:00 Asia/Jakarta it asks the provider
 * adapter for its model list and records a pending price diff for each matching AiModel row whose prices
 * moved (RNX-431: an admin applies or dismisses it; no price is written here), alerting (Logger.error
 * plus a catalog_changes row, no email — D50) on a price that moved more than the alert ratio or a
 * model whose cost per credit at the token mix exceeds its tier's planning cost (RNX-185). The check itself is
 * ProviderPriceRefreshService.checkProviderPrices, callable directly by a test.
 */
@Injectable()
export class ProviderPriceRefreshScheduler {
  constructor(
    private readonly refresh: ProviderPriceRefreshService,
    private readonly providerRouter: ProviderRouter,
  ) {
    this.refresh.setListModeler((provider) =>
      this.providerRouter.listModels(provider),
    );
  }

  @Cron("0 2 * * *", { timeZone: "Asia/Jakarta" })
  async refreshProviderPrices(): Promise<void> {
    await this.refresh.checkProviderPrices("openrouter");
  }
}
