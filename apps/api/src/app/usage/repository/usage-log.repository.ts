import { Injectable } from "@nestjs/common";
import type { Prisma, UsageLog } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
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

  /** One page of the user's rows that match the filter, newest first: `take` rows after skipping `skip`. */
  findPageByUser(
    userId: string,
    filter: UsageLogFilter,
    page: { take: number; skip: number },
    tx?: DbTransaction,
  ): Promise<UsageLog[]> {
    return (tx ?? this.prisma).usageLog.findMany({
      where: this.buildWhere(userId, filter),
      orderBy: { createdAt: "desc" },
      take: page.take,
      skip: page.skip,
    });
  }

  /** How many of the user's rows match the filter. */
  countByUser(userId: string, filter: UsageLogFilter, tx?: DbTransaction): Promise<number> {
    return (tx ?? this.prisma).usageLog.count({ where: this.buildWhere(userId, filter) });
  }

  /** The condition of the user's rows that match the filter (a filter that is empty or left out is not a condition). */
  private buildWhere(userId: string, filter: UsageLogFilter): Prisma.UsageLogWhereInput {
    const where: Prisma.UsageLogWhereInput = { userId };
    if (filter.model) {
      where.model = filter.model;
    }
    if (filter.startDate || filter.endDate) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (filter.startDate) createdAt.gte = filter.startDate;
      if (filter.endDate) createdAt.lte = filter.endDate;
      where.createdAt = createdAt;
    }
    return where;
  }
}
