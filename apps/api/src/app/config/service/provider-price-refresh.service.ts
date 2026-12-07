import { Injectable, Logger } from "@nestjs/common";
import { Decimal } from "@prisma/client/runtime/client";
import { TransactionService } from "../../prisma/transaction.service";
import type { DbTransaction } from "../../prisma/db-transaction";
import { CatalogChangeRepository } from "../../offers/repository/catalog-change.repository";
import { AiModelRepository } from "../repository/ai-model.repository";
import { AppConfigRepository } from "../repository/app-config.repository";
import { ModelPriceDiffRepository } from "../repository/model-price-diff.repository";
import { TierRateRepository } from "../../offers/repository/tier-rate.repository";
import { TIER_PLANNING_COST_PER_CREDIT } from "../../offers/config/tier-planning-cost-per-credit";
import { computeMixCostPerCredit } from "../utils/compute-mix-cost-per-credit";
import { areSamePrices } from "../utils/are-same-prices";
import { toListedNewPrices } from "../utils/to-listed-new-prices";
import type { PriceRefreshOutcome } from "../types/price-refresh-outcome";
import type { PriceRefreshResult } from "../types/price-refresh-result";
import type { TokenKindValues } from "../types/token-kind-values";

/**
 * AppConfig keys the price refresh reads (RX-21). Both live in the app_configs table like
 * markup_multiplier, read here directly (the registry caches only model and tier-rate rows):
 * - `price_refresh_alert_ratio` (number, default 0.2): alert when a provider price moves by more
 *   than this fraction of the stored price, up or down.
 * - `tier_planning_cost_per_credit_<tier>` (positive dollar amount): replaces the tier's planning cost
 *   per credit from TIER_PLANNING_COST_PER_CREDIT (D237). Any other value is logged as an error and
 *   ignored (RNX-185: no fallback default).
 */
const ALERT_RATIO_CONFIG_KEY = "price_refresh_alert_ratio";
const PLANNING_COST_CONFIG_PREFIX = "tier_planning_cost_per_credit_";
const DEFAULT_ALERT_RATIO = new Decimal("0.2");
const POSITIVE_DOLLAR_AMOUNT = /^\d+(\.\d+)?$/;
const COST_DISPLAY_DECIMALS = 6;
/** RNX-431: the decided_reason of a pending diff the job dismisses itself. */
const PRICES_RETURNED_REASON = "price-refresh: the provider's prices are back to the stored prices";
const DISMISSED_PRICE_REASON = "price-refresh: the provider lists a price an admin dismissed (D587)";

@Injectable()
export class ProviderPriceRefreshService {
  private readonly logger = new Logger(ProviderPriceRefreshService.name);

  constructor(
    private readonly models: AiModelRepository,
    private readonly rates: TierRateRepository,
    private readonly appConfig: AppConfigRepository,
    private readonly changes: CatalogChangeRepository,
    private readonly transactions: TransactionService,
    private readonly diffs: ModelPriceDiffRepository,
  ) {}

  /**
   * The price-refresh check (RX-21), callable directly (the scheduler calls it on its cron; a test
   * calls it without waiting). Fetches the provider's model list and, for every matching AiModel row whose
   * input/output/cached price moved, records a pending price diff (RNX-431) instead of writing the prices: an
   * admin applies or dismisses it. A diff is flagged, and alerted — Logger.error plus a catalog_changes row — when
   * a price moved more than `price_refresh_alert_ratio` or the model's cost per credit at the token mix at the new
   * prices exceeds its tier's planning cost (RNX-185); the alert is written only when the run created the pending
   * diff or changed its new prices, so a repeated run writes nothing new. A model whose prices did not move keeps
   * the planning-cost alert (written on every run, as before) and has its pending diff, if any, dismissed (the
   * provider's prices are back to the stored ones). No email (D50). No AiModel price is written here.
   */
  async checkProviderPrices(
    provider = "openrouter",
  ): Promise<PriceRefreshResult> {
    const listed = await this.listModels(provider);
    if (listed === undefined) {
      this.logger.warn(
        `Provider "${provider}" cannot list models (unsupported, or no LLM_API_KEY / OPENROUTER_API_KEY configured); price refresh skipped`,
      );
      return { checked: 0, diffsRecorded: 0, alerted: 0 };
    }
    const listedById = new Map(listed.map((m) => [m.providerId, m]));
    const alertRatio = await this.readAlertRatio();
    const planningCosts = await this.readPlanningCosts();
    const rows = await this.models.findByProvider(provider);
    const dismissedPrices = await this.diffs.findAdminDismissedPrices(rows.map((row) => row.id));
    const result = { checked: 0, diffsRecorded: 0, alerted: 0 };
    for (const row of rows) {
      const fresh = listedById.get(row.providerId);
      if (!fresh) continue;
      result.checked += 1;
    const changes = await this.collectChanges(row, fresh, alertRatio, planningCosts, provider);
      const changed =
        changes.input !== null || changes.output !== null || changes.cachedChanged;
      const dismissed = dismissedPrices.get(row.id);
      const isDismissedPrice = changed && dismissed !== undefined && areSamePrices(dismissed.prices, toListedNewPrices(row, changes));
      const outcome = !changed
        ? await this.handleUnchanged(row, changes, provider)
        : isDismissedPrice
          ? await this.staySilent(row)
          : await this.recordDiff(row, changes, provider);
      if (outcome.isRecorded) result.diffsRecorded += 1;
      if (outcome.isAlerted) result.alerted += 1;
    }
    return result;
  }

  /** The provider's model list, or undefined when the adapter has no list-models capability. */
  private async listModels(provider: string) {
    return this.listModelsOf(provider);
  }

  /** Injected late (setter injection avoids a ProvidersModule import cycle in tests). */
  private listModelsOf: (provider: string) => Promise<
    | {
        providerId: string;
        inputPrice: string | null;
        outputPrice: string | null;
        cachedInputPrice: string | null;
      }[]
    | undefined
  > = async () => undefined;

  /** The scheduler sets this to the router's listModels (kept out of the constructor for a plain test build). */
  setListModeler(
    listModels: (
      provider: string,
    ) => Promise<
      | {
          providerId: string;
          inputPrice: string | null;
          outputPrice: string | null;
          cachedInputPrice: string | null;
        }[]
      | undefined
    >,
  ) {
    this.listModelsOf = listModels;
  }

  /** Computes the three new prices and the alerts they raise, without writing anything. */
  private async collectChanges(
    row: {
      providerId: string;
      modelName: string;
      tier: string;
      inputPrice: Decimal;
      outputPrice: Decimal;
      cachedInputPrice: Decimal | null;
    },
    fresh: {
      providerId: string;
      inputPrice: string | null;
      outputPrice: string | null;
      cachedInputPrice: string | null;
    },
    alertRatio: Decimal,
    planningCosts: Map<string, Decimal>,
    provider: string,
  ): Promise<{
    input: Decimal | null;
    output: Decimal | null;
    cachedChanged: boolean;
    cachedPrice: Decimal | null;
    alerts: string[];
  }> {
    const alerts: string[] = [];
    const input = fresh.inputPrice !== null ? new Decimal(fresh.inputPrice) : null;
    const output = fresh.outputPrice !== null ? new Decimal(fresh.outputPrice) : null;
    const cachedPrice =
      fresh.cachedInputPrice !== null ? new Decimal(fresh.cachedInputPrice) : null;
    const moved = (oldPrice: Decimal, newPrice: Decimal | null): boolean =>
      newPrice !== null &&
      newPrice.sub(oldPrice).abs().greaterThan(oldPrice.mul(alertRatio));
    const inputChanged = input !== null && !input.eq(row.inputPrice);
    const outputChanged = output !== null && !output.eq(row.outputPrice);
    const cachedChanged =
      cachedPrice !== null &&
      (row.cachedInputPrice === null || !cachedPrice.eq(row.cachedInputPrice));
    if (moved(row.inputPrice, input) || moved(row.outputPrice, output)) {
      alerts.push(
        `Model ${row.providerId} (${row.modelName}, tier ${row.tier}): price moved more than ${alertRatio} of the stored price (input ${row.inputPrice} -> ${input ?? "unchanged"}, output ${row.outputPrice} -> ${output ?? "unchanged"})`,
      );
    }
    // The prices the row holds after this run: the provider's list price, the stored one where the
    // provider lists none; no cached price at all prices the cached share at the new-input price.
    const newInputPrice = input ?? row.inputPrice;
    const planningAlert = await this.findPlanningAlert(
      row,
      {
        newInput: newInputPrice,
        cachedInput: cachedPrice ?? row.cachedInputPrice ?? newInputPrice,
        output: output ?? row.outputPrice,
      },
      planningCosts,
      provider,
    );
    if (planningAlert !== null) alerts.push(planningAlert);
    return {
      input: inputChanged ? input : null,
      output: outputChanged ? output : null,
      cachedChanged,
      cachedPrice,
      alerts,
    };
  }

  /**
   * The planning-cost alert (RNX-185, docs/credits.md section 14.5): the model's cost per credit at the
   * token mix against its tier's planning cost, or null when it is not above it. A tier with no planning
   * cost, or whose rates blend to 0, logs an error naming the tier and gets no check (no default, D237).
   */
  private async findPlanningAlert(
    row: { providerId: string; modelName: string; tier: string },
    pricesPerToken: TokenKindValues,
    planningCosts: Map<string, Decimal>,
    provider: string,
  ): Promise<string | null> {
    const planningCost = planningCosts.get(row.tier);
    if (planningCost === undefined) {
      this.logger.error(
        `RNX-185: tier ${row.tier} has no planning cost per credit; planning-cost check skipped for model ${row.providerId}`,
      );
      return null;
    }
    const ratesPerMillionTokens = await this.readTierRates(row.tier);
    const costPerCredit = computeMixCostPerCredit({ pricesPerToken, ratesPerMillionTokens });
    if (!costPerCredit.isFinite()) {
      // The tier's rates blend to 0 at the mix: x / 0 is Infinity and 0 / 0 is NaN, neither a cost to compare.
      this.logger.error(
        `RNX-185: tier ${row.tier} has rates that blend to 0 at the token mix; planning-cost check skipped for model ${row.providerId}`,
      );
      return null;
    }
    if (!costPerCredit.greaterThan(planningCost)) return null;
    return `Model ${row.providerId} (${row.modelName}), tier ${row.tier}: costs ${costPerCredit.toFixed(COST_DISPLAY_DECIMALS)} dollars per credit, above the tier's planning cost ${planningCost.toFixed()} (price basis: ${provider} list price at the token mix 0.36 new input / 0.54 cached input / 0.10 output, over the tier rates blended at the same mix)`;
  }

  /** The tier's three rates (credits per 1,000,000 tokens) from the tier_rates table. */
  private async readTierRates(tier: string): Promise<TokenKindValues> {
    const rate = await this.rates.findRate(tier);
    // No seeded rate row: 1 credit per 1,000,000 tokens of every kind (the most expensive reading) so a
    // missing tier rate alerts rather than silently passing; the seed (bun run seed:tier-rates) always sets rows.
    return {
      newInput: rate?.inputCreditsPerToken ?? new Decimal(1),
      cachedInput: rate?.cachedCreditsPerToken ?? new Decimal(1),
      output: rate?.outputCreditsPerToken ?? new Decimal(1),
    };
  }

  /**
   * RNX-431: records the model's pending diff (old = the stored prices, new = the provider's, the stored one where it
   * lists none) and, only when that created the diff or changed its new prices, the alert rows, in one transaction.
   */
  private async recordDiff(
    row: { id: string; providerId: string; modelName: string; tier: string; inputPrice: Decimal; outputPrice: Decimal; cachedInputPrice: Decimal | null },
    changes: Awaited<ReturnType<ProviderPriceRefreshService["collectChanges"]>>,
    provider: string,
  ): Promise<PriceRefreshOutcome> {
    return this.transactions.run(async (tx) => {
      const isRecorded = await this.diffs.recordPending(
        {
          modelId: row.id,
          oldPrices: { inputPrice: row.inputPrice, outputPrice: row.outputPrice, cachedInputPrice: row.cachedInputPrice },
          newPrices: toListedNewPrices(row, changes),
          flagged: changes.alerts.length > 0,
          flagReasons: changes.alerts,
        },
        tx,
      );
      if (!isRecorded) return { isRecorded, isAlerted: false };
      await this.writeAlerts(row, changes, provider, tx);
      return { isRecorded, isAlerted: changes.alerts.length > 0 };
    });
  }

  /**
   * D587: the provider still lists the price an admin dismissed last for this model: no pending diff and no alert. A
   * pending diff with another price is dismissed, as that price is no longer offered.
   */
  private async staySilent(row: { id: string }): Promise<PriceRefreshOutcome> {
    await this.diffs.dismissPendingOfModel(row.id, DISMISSED_PRICE_REASON);
    return { isRecorded: false, isAlerted: false };
  }

  /**
   * RNX-431: a model whose prices did not move. Its pending diff, if any, is dismissed (the provider's prices are back
   * to the stored ones, so applying it would be wrong); its planning-cost alert, if any, is written as before (RNX-185).
   */
  private async handleUnchanged(
    row: { id: string; providerId: string; modelName: string; tier: string; inputPrice: Decimal; outputPrice: Decimal; cachedInputPrice: Decimal | null },
    changes: Awaited<ReturnType<ProviderPriceRefreshService["collectChanges"]>>,
    provider: string,
  ): Promise<PriceRefreshOutcome> {
    await this.diffs.dismissPendingOfModel(row.id, PRICES_RETURNED_REASON);
    if (changes.alerts.length === 0) return { isRecorded: false, isAlerted: false };
    await this.transactions.run((tx) => this.writeAlerts(row, changes, provider, tx));
    return { isRecorded: false, isAlerted: true };
  }

  /** Logs each alert and writes its catalog_changes row (the stored prices before, the provider's after) on `tx`. */
  private async writeAlerts(
    row: { id: string; inputPrice: Decimal; outputPrice: Decimal; cachedInputPrice: Decimal | null },
    changes: Awaited<ReturnType<ProviderPriceRefreshService["collectChanges"]>>,
    provider: string,
    tx: DbTransaction,
  ): Promise<void> {
    const before = {
      inputPrice: row.inputPrice.toNumber(),
      outputPrice: row.outputPrice.toNumber(),
      cachedInputPrice: row.cachedInputPrice?.toNumber() ?? null,
    };
    const after = {
      inputPrice: changes.input?.toNumber() ?? before.inputPrice,
      outputPrice: changes.output?.toNumber() ?? before.outputPrice,
      cachedInputPrice: changes.cachedPrice?.toNumber() ?? before.cachedInputPrice,
    };
    for (const alert of changes.alerts) {
      this.logger.error(`RX-21 price alert: ${alert}`);
      await this.changes.create(
        {
          entity: "ai_model",
          entityId: row.id,
          changedBy: `price-refresh:${provider}`,
          reason: alert,
          before,
          after,
        },
        tx,
      );
    }
  }

  private async readAlertRatio(): Promise<Decimal> {
    const value = await this.appConfig.findValue(ALERT_RATIO_CONFIG_KEY);
    return value !== null ? new Decimal(value) : DEFAULT_ALERT_RATIO;
  }

  /** Each tier's planning cost per credit: the D237 table, replaced per tier by a valid AppConfig row. */
  private async readPlanningCosts(): Promise<Map<string, Decimal>> {
    const rows = await this.appConfig.findValuesByKeyPrefix(PLANNING_COST_CONFIG_PREFIX);
    const costs = new Map<string, Decimal>();
    for (const [tier, cost] of Object.entries(TIER_PLANNING_COST_PER_CREDIT)) {
      costs.set(tier, new Decimal(cost));
    }
    for (const row of rows) {
      const tier = row.key.slice(PLANNING_COST_CONFIG_PREFIX.length);
      const value = row.value.trim();
      if (!POSITIVE_DOLLAR_AMOUNT.test(value) || new Decimal(value).isZero()) {
        this.logger.error(
          `RNX-185: AppConfig ${row.key} = "${row.value}" is not a positive dollar amount and is ignored; tier ${tier} keeps ${costs.get(tier)?.toFixed() ?? "no planning cost"}`,
        );
        continue;
      }
      costs.set(tier, new Decimal(value));
    }
    return costs;
  }
}
