import type { DynamicModule } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { areSchedulersEnabled } from "./are-schedulers-enabled";

/**
 * RNX-406: the one place the scheduler is wired. With SCHEDULERS_ENABLED=false the module's explorer skips every @Cron
 * method (`cronJobs: false`, @nestjs/schedule schedule.explorer.js), so no job is registered or runs in a web task.
 */
export function createScheduleModule(env: NodeJS.ProcessEnv = process.env): DynamicModule {
  return ScheduleModule.forRoot({ cronJobs: areSchedulersEnabled(env) });
}
