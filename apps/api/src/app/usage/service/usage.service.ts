import { Injectable } from "@nestjs/common";
import { UsageLogRepository } from "../repository/usage-log.repository";
import type { LogUsageParams } from "../types/log-usage-params";

@Injectable()
export class UsageService {
  constructor(private readonly usageLogs: UsageLogRepository) {}

  async logUsage(params: LogUsageParams): Promise<void> {
    await this.usageLogs.create(params);
  }

  async getUsageByUser(
    userId: string,
    options?: {
      limit?: number;
      offset?: number;
      model?: string;
      startDate?: Date;
      endDate?: Date;
    },
  ) {
    const filter = { model: options?.model, startDate: options?.startDate, endDate: options?.endDate };

    const [logs, total] = await Promise.all([
      this.usageLogs.findPageByUser(userId, filter, { take: options?.limit ?? 50, skip: options?.offset ?? 0 }),
      this.usageLogs.countByUser(userId, filter),
    ]);

    return { logs, total };
  }
}
