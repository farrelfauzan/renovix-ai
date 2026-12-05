import { Injectable, Logger } from "@nestjs/common";
import { TransactionService } from "../../prisma/transaction.service";
import { PURGE_PAGE_SIZE } from "../config/purge-page-size";
import { PURGE_ROW_TIMEOUT_MS } from "../config/purge-row-timeout-ms";
import { PurgeLockRepository } from "../repository/purge-lock.repository";
import { PurgeTargetsService } from "./purge-targets.service";
import type { PurgeModelCount } from "../types/purge-model-count";
import type { PurgeOutcome } from "../types/purge-outcome";
import type { PurgeTarget } from "../types/purge-target";
import { describePurgeError } from "../utils/describe-purge-error";
import { formatPurgeLogLine } from "../utils/format-purge-log-line";
import { purgeCutoff } from "../../../common/utils/purge-cutoff";

/**
 * RNX-127: erases the soft-deleted rows whose retention window (decision 23, SOFT_DELETE_RETENTION_DAYS) has passed.
 * Each row is erased in its own transaction, so one failing row is counted and logged and the others still go. Safe on
 * several API instances at once: every row transaction holds the purge's advisory lock, and a row another transaction
 * holds is skipped and left to it.
 */
@Injectable()
export class SoftDeletePurgeService {
  private readonly logger = new Logger(SoftDeletePurgeService.name);

  constructor(
    private readonly purgeTargets: PurgeTargetsService,
    private readonly purgeLock: PurgeLockRepository,
    private readonly transactions: TransactionService,
  ) {}

  /**
   * Erases every row deleted at or before `now` minus the window, model by model in the targets' order, logs one line
   * with the counts per model (no personal data) and returns the counts.
   */
  async purgeDueRows(now: Date): Promise<PurgeModelCount[]> {
    const cutoff = purgeCutoff(now);
    const counts: PurgeModelCount[] = [];
    for (const target of this.purgeTargets.targets) counts.push(await this.purgeModel(target, cutoff));
    this.logger.log(formatPurgeLogLine(counts));
    return counts;
  }

  /**
   * Erases the due rows of one model, a page at a time in id order. The next page starts after the last id listed, so a
   * row skipped or failed is not listed again and the loop ends once a page is short.
   */
  private async purgeModel(target: PurgeTarget, cutoff: Date): Promise<PurgeModelCount> {
    const count: PurgeModelCount = { model: target.model, purged: 0, skipped: 0, failed: 0 };
    let afterId = "";
    for (;;) {
      const page = await target.listDueIds({ cutoff, afterId, limit: PURGE_PAGE_SIZE });
      for (const { id } of page) {
        const outcome = await this.purgeRow(target, id, cutoff);
        if (outcome !== "notClaimed") count[outcome] += 1;
      }
      if (page.length < PURGE_PAGE_SIZE) return count;
      afterId = page[page.length - 1].id;
    }
  }

  /**
   * Deletes the row's stored files first (D490: outside any transaction, so no row lock is held across storage calls),
   * then erases the row in its own transaction under the purge lock. A failure of either leaves the row for the next run
   * and is logged by the model and the error's name and code only (never a key or a message).
   */
  private async purgeRow(target: PurgeTarget, id: string, cutoff: Date): Promise<PurgeOutcome> {
    try {
      await target.deleteFiles?.(id, cutoff);
      return await this.transactions.run(
        async (tx) => {
          await this.purgeLock.lockPurge(tx);
          return target.purgeRow(id, cutoff, tx);
        },
        { timeout: PURGE_ROW_TIMEOUT_MS },
      );
    } catch (err) {
      this.logger.error(`Soft-delete purge: one ${target.model} row failed (${describePurgeError(err)})`);
      return "failed";
    }
  }
}
