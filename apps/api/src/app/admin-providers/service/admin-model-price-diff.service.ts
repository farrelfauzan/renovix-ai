import { ConflictException, Injectable } from "@nestjs/common";
import { ModelRegistryService } from "../../config/model-registry.service";
import { AiModelRepository } from "../../config/repository/ai-model.repository";
import { ModelPriceDiffRepository } from "../../config/repository/model-price-diff.repository";
import type { DbTransaction } from "../../prisma/db-transaction";
import type { Audited } from "../types/audited";
import type { ModelPriceDiffView } from "../types/model-price-diff-view";
import type { PriceDiffApplyResult } from "../types/price-diff-apply-result";
import type { PriceDiffDecision } from "../types/price-diff-decision";
import type { PriceDiffDismissResult } from "../types/price-diff-dismiss-result";
import { toPriceDiffApplyChange } from "../utils/to-price-diff-apply-change";
import { toModelPriceDiffView } from "../utils/to-model-price-diff-view";

const LIST_CHANGED = "The pending price diff changed since it was listed (or another admin decided it); list it again and decide again";

/**
 * The pending price diffs the daily price refresh records (RNX-431), under /admin/models/price-diff: list them, apply them
 * (the models get the new prices) or dismiss them (no price changes). A decision takes over every pending diff at once;
 * a decision that finds none (nothing recorded, or another admin decided first) is a 409 and changes nothing.
 */
@Injectable()
export class AdminModelPriceDiffService {
  constructor(
    private readonly diffs: ModelPriceDiffRepository,
    private readonly models: AiModelRepository,
    private readonly registry: ModelRegistryService,
  ) {}

  /** Every pending diff with its model, oldest first. */
  async listPending(): Promise<ModelPriceDiffView[]> {
    const records = await this.diffs.findPending();
    return records.map(toModelPriceDiffView);
  }

  /**
   * Applies the listed pending diffs on `tx`: marks them applied (admin, time, reason), reads each model's current prices under
   * a row lock (to name the changed fields on the audit row, D197), writes the new prices and price_updated_at, and makes the model registry
   * reload on its next lookup. 409, and the transaction rolls back, when any listed diff is no longer pending or changed
   * since it was listed (nothing is applied then).
   */
  async apply(decision: PriceDiffDecision, tx: DbTransaction): Promise<Audited<PriceDiffApplyResult>> {
    const claimed = await this.diffs.claimPending({ status: "applied", ...decision }, tx);
    if (claimed.length !== decision.diffs.length) throw new ConflictException(LIST_CHANGED);
    const current = await this.models.lockPrices(
      claimed.map((diff) => diff.modelId),
      tx,
    );
    for (const diff of claimed) await this.models.updatePrices(diff.modelId, diff.prices, tx);
    this.registry.expireCache();
    const change = toPriceDiffApplyChange(current, claimed);
    return { result: { applied: claimed.length }, change };
  }

  /** Dismisses the listed pending diffs on `tx` (admin, time, reason); no price changes. 409, nothing dismissed, when any changed since listed. */
  async dismiss(decision: PriceDiffDecision, tx: DbTransaction): Promise<Audited<PriceDiffDismissResult>> {
    const claimed = await this.diffs.claimPending({ status: "dismissed", ...decision }, tx);
    if (claimed.length !== decision.diffs.length) throw new ConflictException(LIST_CHANGED);
    const slugs = claimed.map((diff) => diff.slug).sort().join(",");
    const change = {
      before: { status: "pending", models: claimed.length, slugs },
      after: { status: "dismissed", models: claimed.length, slugs },
    };
    return { result: { dismissed: claimed.length }, change };
  }
}
