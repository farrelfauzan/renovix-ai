import { Logger } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { Test } from "@nestjs/testing";
import { createScheduleModule } from "../../../common/utils/create-schedule-module";
import type { ProviderHealthService } from "../service/provider-health.service";
import { ProviderHealthScheduler } from "./provider-health.scheduler";

// RNX-432: the provider health job's tick (every minute) and its registration behind SCHEDULERS_ENABLED (RNX-406).

/** The cron jobs registered for the health scheduler (its real @Cron method, no service behind it) under `env`. */
const registeredCronCount = async (env: NodeJS.ProcessEnv): Promise<number> => {
  const moduleRef = await Test.createTestingModule({
    imports: [createScheduleModule(env)],
    providers: [{ provide: ProviderHealthScheduler, useValue: Object.create(ProviderHealthScheduler.prototype) as object }],
  }).compile();
  await moduleRef.init();
  const actualCount = moduleRef.get(SchedulerRegistry).getCronJobs().size;
  await moduleRef.close();
  return actualCount;
};

describe("ProviderHealthScheduler (RNX-432)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("AC2: SCHEDULERS_ENABLED=false registers no health job", async () => {
    expect(await registeredCronCount({ SCHEDULERS_ENABLED: "false" })).toBe(0);
  });

  it("AC2 control: SCHEDULERS_ENABLED=true registers the health job", async () => {
    expect(await registeredCronCount({ SCHEDULERS_ENABLED: "true" })).toBe(1);
  });

  it("a tick while the previous run is still going is skipped (no second run), and the next tick after it runs again", async () => {
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    let finishFirstRun!: () => void;
    const mockCheckDueProviders = jest
      .fn<Promise<void>, []>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirstRun = resolve)))
      .mockResolvedValue(undefined);
    const scheduler = new ProviderHealthScheduler({ checkDueProviders: mockCheckDueProviders } as unknown as ProviderHealthService);

    const firstRun = scheduler.checkProviderHealth();
    await scheduler.checkProviderHealth();
    const callsWhileRunning = mockCheckDueProviders.mock.calls.length;
    finishFirstRun();
    await firstRun;
    await scheduler.checkProviderHealth();

    expect(callsWhileRunning).toBe(1);
    expect(mockCheckDueProviders).toHaveBeenCalledTimes(2);
  });

  it("a run that throws does not leave the job stuck: the next tick runs", async () => {
    const mockCheckDueProviders = jest.fn<Promise<void>, []>().mockRejectedValueOnce(new Error("database down")).mockResolvedValue(undefined);
    const scheduler = new ProviderHealthScheduler({ checkDueProviders: mockCheckDueProviders } as unknown as ProviderHealthService);

    await expect(scheduler.checkProviderHealth()).rejects.toThrow("database down");
    await scheduler.checkProviderHealth();

    expect(mockCheckDueProviders).toHaveBeenCalledTimes(2);
  });
});
