import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { QueryBuilder } from "../../prisma/query-builder";
import type { PageRequest } from "../../prisma/query-builder.types";
import type { LogUsageParams } from "../types/log-usage-params";
import type { UsageLogFilter } from "../types/usage-log-filter";

/** The queries on `usage_logs` (RNX-142): one row per logged model call, listed per user on GET /usage. */
@Injectable()
export class UsageLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores one usage row. */
  async create(params: LogUsageParams, tx?: DbTransaction): Promise<void> {
    await (tx ?? this.prisma).usageLog.create({
      data: {
        userId: params.userId,
        model: params.model,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        cost: params.cost,
        latencyMs: params.latencyMs,
        provider: params.provider,
      },
    });
  }

  /** One page of the user's rows that match the filter, newest first, and how many match; a filter that is empty or left out adds no condition (RNX-143). */
  findPageByUser(userId: string, filter: UsageLogFilter, page: PageRequest, tx?: DbTransaction) {
    return QueryBuilder.of((tx ?? this.prisma).usageLog, { scope: { userId } })
      .where(filter.model && { model: filter.model })
      .where(filter.startDate && { createdAt: { gte: filter.startDate } })
      .where(filter.endDate && { createdAt: { lte: filter.endDate } })
      .orderBy({ createdAt: "desc" })
      .paginate(page);
  }
}
