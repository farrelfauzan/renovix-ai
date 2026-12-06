import type { Decimal } from "@prisma/client/runtime/client";

/** One model call's usage, as UsageService.logUsage stores it in `usage_logs`. */
export interface LogUsageParams {
  userId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cost: Decimal;
  latencyMs: number;
  provider: string;
}
