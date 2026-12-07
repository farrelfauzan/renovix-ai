import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Type } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { SchedulerRegistry } from "@nestjs/schedule";
import { SCHEDULE_CRON_OPTIONS } from "@nestjs/schedule/dist/schedule.constants";
import { Test } from "@nestjs/testing";
import { CreditReservationSweepScheduler } from "../../app/billing/scheduler/credit-reservation-sweep.scheduler";
import { WeeklyFreeResetScheduler } from "../../app/billing/scheduler/weekly-free-reset.scheduler";
import { ProviderHealthScheduler } from "../../app/admin-providers/scheduler/provider-health.scheduler";
import { ProviderPriceRefreshScheduler } from "../../app/config/scheduler/provider-price-refresh.scheduler";
import { EmailScheduler } from "../../app/email/scheduler/email.scheduler";
import { SystemKnowledgeService } from "../../app/knowledge/service/system-knowledge.service";
import { WebSearchUsageExpiryScheduler } from "../../app/mcp/scheduler/web-search-usage-expiry.scheduler";
import { PaymentReconciliationScheduler } from "../../app/payments/scheduler/payment-reconciliation.scheduler";
import { CreditWarningScheduler } from "../../app/portal/scheduler/credit-warning.scheduler";
import { PortalTierService } from "../../app/portal/service/portal-tier.service";
import { SoftDeletePurgeScheduler } from "../../app/purge/scheduler/soft-delete-purge.scheduler";
import { ReminderScheduler } from "../../app/reminder/scheduler/reminder.scheduler";
import { UsageRollupScheduler } from "../../app/admin-usage/scheduler/usage-rollup.scheduler";
import { createScheduleModule } from "./create-schedule-module";

// marked ships ESM only and is pulled in by the reminder scheduler's imports; no job here parses markdown.
jest.mock("marked", () => ({ Lexer: class {} }));

// RNX-406: SCHEDULERS_ENABLED=false registers no @Cron job (web tasks); unset or true registers every job as before.

const CRON_METHODS: ReadonlyArray<readonly [Type<object>, string]> = [
  [PaymentReconciliationScheduler, "runWhenDue"],
  [CreditWarningScheduler, "runCheck"],
  [PortalTierService, "resetDailyRequestCounts"],
  [PortalTierService, "cleanupAnonymousCounters"],
  [PortalTierService, "cleanupStaleSessions"],
  [ProviderPriceRefreshScheduler, "refreshProviderPrices"],
  [UsageRollupScheduler, "buildClosedDays"],
  [ReminderScheduler, "processReminders"],
  [WebSearchUsageExpiryScheduler, "expireOldUsage"],
  [SoftDeletePurgeScheduler, "purgeDueRows"],
  [SystemKnowledgeService, "handleCron"],
  [EmailScheduler, "processEmailJobs"],
  [CreditReservationSweepScheduler, "sweepExpiredReservations"],
  [WeeklyFreeResetScheduler, "resetWeeklyFreeWallets"],
  [ProviderHealthScheduler, "checkProviderHealth"],
];

const countCronDecorators = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return total + countCronDecorators(path);
    if (!entry.name.endsWith(".ts") || entry.name.endsWith(".spec.ts")) return total;
    return total + (readFileSync(path, "utf8").match(/^\s*@Cron\(/gm)?.length ?? 0);
  }, 0);

// An instance with the real class's @Cron methods and no constructor, services or start-up hooks (those are not under test).
const createSchedulerStub = (schedulerClass: Type<object>): object =>
  Object.create(Object.create(schedulerClass.prototype, { onApplicationBootstrap: { value: undefined } }) as object) as object;

const registeredCronCount = async (env: NodeJS.ProcessEnv): Promise<number> => {
  const classes = [...new Set(CRON_METHODS.map(([schedulerClass]) => schedulerClass))];
  const moduleRef = await Test.createTestingModule({
    imports: [createScheduleModule(env)],
    providers: classes.map((schedulerClass) => ({ provide: schedulerClass, useValue: createSchedulerStub(schedulerClass) })),
  }).compile();
  await moduleRef.init();
  const actualCount = moduleRef.get(SchedulerRegistry).getCronJobs().size;
  await moduleRef.close();
  return actualCount;
};

describe("createScheduleModule (RNX-406)", () => {
  it("control: the list below is every @Cron method in apps/api/src and each carries cron metadata", () => {
    const reflector = new Reflector();
    expect(countCronDecorators(join(__dirname, "../.."))).toBe(15);
    expect(CRON_METHODS).toHaveLength(15);
    CRON_METHODS.forEach(([schedulerClass, methodName]) => {
      const method = (schedulerClass.prototype as Record<string, unknown>)[methodName];
      expect(reflector.get(SCHEDULE_CRON_OPTIONS, method as () => void)).toBeDefined();
    });
  });

  it("AC1: SCHEDULERS_ENABLED=false registers no cron job", async () => {
    expect(await registeredCronCount({ SCHEDULERS_ENABLED: "false" })).toBe(0);
  });

  it.each([
    ["unset", {}],
    ["empty", { SCHEDULERS_ENABLED: "" }],
    ["true", { SCHEDULERS_ENABLED: "true" }],
  ])("AC3: SCHEDULERS_ENABLED %s registers all 15 cron jobs", async (_label, inputEnv) => {
    expect(await registeredCronCount(inputEnv)).toBe(15);
  });
});
