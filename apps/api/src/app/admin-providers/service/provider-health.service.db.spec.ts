import { randomBytes } from "node:crypto";
import { BadRequestException, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TestingModule } from "@nestjs/testing";
import { MINUTE, seedAdminRoles, useFakeDate } from "../../../../test/admin-auth";
import { createModel, createProvider } from "../../../../test/factories";
import {
  blockOutbound,
  chatCompletion,
  OutboundBlocker,
  sendJson,
  startStubHttpServer,
  StubHttpServer,
  StubRequest,
} from "../../../../test/llm-stub";
import { resetDatabase } from "../../../../test/test-database";
import { createTestModule } from "../../../../test/test-module";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { PrismaService } from "../../prisma/prisma.service";
import { OpenRouterAdapter } from "../../providers/openrouter.adapter";
import { ProviderRouter } from "../../providers/provider-router";
import type { ModelConnection } from "../../providers/types/model-connection";
import { ProviderRepository } from "../repository/provider.repository";
import { ProviderHealthScheduler } from "../scheduler/provider-health.scheduler";
import { ProviderHealthService } from "./provider-health.service";
import { ProviderKeyCryptoService } from "./provider-key-crypto.service";

// RNX-432 (test database — needs TEST_DATABASE_URL): the provider health job, with the real ProviderRouter and
// OpenRouterAdapter against local stub providers (every other host is blocked). Each provider's model has its own slug,
// so the stub's requests show which provider was tested. Obviously fake keys only.

const P_KEY = "rnx432-marker-key-not-real-p";
const FALLBACK_KEY = "rnx432-marker-key-not-real-fallback";
/** The breaker's number (provider-circuit-breaker.ts). */
const FAILURES_TO_OPEN = 5;
/** The interval while providerHealthIntervalMinutes is not set. */
const DEFAULT_INTERVAL_MINUTES = 60;
/** RNX-433: the reason a check stores when the key does not open (the manual test's 409 message). */
const KEY_UNREADABLE = "the stored key can't be decrypted with the current LLM_KEY_ENCRYPTION_KEY; re-enter the key";

let provider: StubHttpServer;
let fallbackProvider: StubHttpServer;
let blocker: OutboundBlocker;
let warnings: string[];
let savedLlmProvider: string | undefined;

/** The health check's request: the manual test's one minimal "ping" (openrouter.adapter.ts testConnection). */
const isHealthRequest = (req: StubRequest): boolean => req.body?.messages?.[0]?.content === "ping";
/** The model slugs the health check sent, in order. */
const testedSlugs = (): string[] => provider.requests.filter(isHealthRequest).map((req) => req.body.model as string);
/** A key sealed under another LLM_KEY_ENCRYPTION_KEY, as if the encryption key changed after it was stored. */
const sealUnderAnotherKey = (apiKey: string): string => {
  const current = process.env.LLM_KEY_ENCRYPTION_KEY;
  process.env.LLM_KEY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  try {
    return new ProviderKeyCryptoService().seal(apiKey).ciphertext;
  } finally {
    process.env.LLM_KEY_ENCRYPTION_KEY = current;
  }
};

describe("RNX-432: the provider health job (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let router: ProviderRouter;
  let scheduler: ProviderHealthScheduler;
  let settings: PlatformSettingsService;
  let adminId: string;

  beforeAll(async () => {
    [provider, fallbackProvider] = await Promise.all([startStubHttpServer(), startStubHttpServer()]);
    savedLlmProvider = process.env.LLM_PROVIDER;
    delete process.env.LLM_PROVIDER;
    router = new ProviderRouter(new OpenRouterAdapter(new ConfigService()));
    ({ moduleRef, prisma } = await createTestModule({
      providers: [ProviderHealthService, ProviderHealthScheduler, PlatformSettingsService, { provide: ProviderRouter, useValue: router }],
    }));
    scheduler = moduleRef.get(ProviderHealthScheduler);
    settings = moduleRef.get(PlatformSettingsService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await seedAdminRoles(prisma);
    adminId = (await prisma.adminUser.create({ data: { email: "rnx432@example.test", passwordHash: "not-a-real-hash", role: "operations" } })).id;
    blocker = blockOutbound();
    for (const stub of [provider, fallbackProvider]) {
      stub.requests.length = 0;
      stub.respond((_req, res) => sendJson(res, 200, chatCompletion(stub === provider ? "from P" : "from fallback")));
    }
    warnings = [];
    jest.spyOn(Logger.prototype, "warn").mockImplementation((message: unknown) => void warnings.push(String(message)));
    useFakeDate();
  });

  afterEach(() => {
    jest.useRealTimers();
    blocker.restore();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await moduleRef?.close();
    await Promise.all([provider?.close(), fallbackProvider?.close()]);
    if (savedLlmProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = savedLlmProvider;
  });

  /** A provider record on the stub with one model (`slug`), last tested `testedMinutesAgo` minutes ago (null: never). */
  const seedProvider = async ({
    slug,
    testedMinutesAgo = 2 * DEFAULT_INTERVAL_MINUTES,
    status = "active",
    isModelActive = true,
  }: {
    slug: string;
    testedMinutesAgo?: number | null;
    status?: "active" | "inactive";
    isModelActive?: boolean;
  }) => {
    const lastTestedAt = testedMinutesAgo === null ? null : new Date(Date.now() - testedMinutesAgo * MINUTE);
    const record = await createProvider(prisma, {
      createdByAdminId: adminId,
      baseUrl: provider.baseUrl,
      apiKey: P_KEY,
      status,
      lastTestedAt,
      lastTestResult: lastTestedAt === null ? null : "success",
    });
    await createModel(prisma, { providerRecordId: record.id, slug, active: isModelActive });
    return record;
  };

  /** A user's chat request on the provider's model, with a fallback model on another provider (RNX-179). */
  const userChat = (providerRecordId: string, slug: string) => {
    const fallback: ModelConnection = { slug: "rnx432/fallback", baseUrl: fallbackProvider.baseUrl, apiKey: FALLBACK_KEY, providerName: "Fallback", providerRecordId: "rnx432-fallback" };
    const connection: ModelConnection = { slug, baseUrl: provider.baseUrl, apiKey: P_KEY, providerName: "P", providerRecordId, fallbacks: [fallback] };
    return router.chat({ model: slug, connection, messages: [{ role: "user", content: "hi" }] });
  };

  describe("AC1 (D332): a failing health check never reaches the circuit breaker", () => {
    it("6 failed health checks in a row: the provider stays active, and a user's chat is still served by it (its breaker stays closed)", async () => {
      const record = await seedProvider({ slug: "rnx432/p" });
      provider.respond((req, res) => (isHealthRequest(req) ? sendJson(res, 503, { error: "upstream says no" }) : sendJson(res, 200, chatCompletion("from P"))));
      // Each tick an interval later than the one before; the user's chat runs right after the last one (the clock is not
      // moved past it, so a breaker opened by the checks would still be open).
      for (let tick = 0; tick < FAILURES_TO_OPEN + 1; tick++) {
        if (tick > 0) jest.setSystemTime(Date.now() + (DEFAULT_INTERVAL_MINUTES + 1) * MINUTE);
        await scheduler.checkProviderHealth();
      }
      const stored = await prisma.provider.findUniqueOrThrow({ where: { id: record.id } });

      const actualResponse = await userChat(record.id, "rnx432/p");

      expect(testedSlugs()).toEqual(Array(FAILURES_TO_OPEN + 1).fill("rnx432/p"));
      expect(stored.status).toBe("active");
      expect(stored.lastTestResult).not.toBe("success");
      expect(actualResponse.servedBy).toEqual({ slug: "rnx432/p", providerName: "P" });
      expect(actualResponse.choices[0].message.content).toBe("from P");
      expect(fallbackProvider.requests).toHaveLength(0);
      expect(warnings.filter((warning) => /\[circuit\]/.test(warning))).toEqual([]);
    });

    it("control: 5 failed user chats on the provider do open its breaker (the next chat goes to the fallback)", async () => {
      const record = await seedProvider({ slug: "rnx432/p" });
      provider.respond((_req, res) => sendJson(res, 503, { error: "upstream says no" }));
      for (let call = 0; call < FAILURES_TO_OPEN; call++) await userChat(record.id, "rnx432/p");
      provider.respond((_req, res) => sendJson(res, 200, chatCompletion("from P")));

      const actualResponse = await userChat(record.id, "rnx432/p");

      expect(actualResponse.servedBy).toEqual({ slug: "rnx432/fallback", providerName: "Fallback" });
      expect(provider.requests).toHaveLength(FAILURES_TO_OPEN);
    });
  });

  it("tests only the active providers whose last test is older than the interval (not set: 60 minutes), and a never-tested one", async () => {
    await seedProvider({ slug: "rnx432/due", testedMinutesAgo: DEFAULT_INTERVAL_MINUTES + 1 });
    await seedProvider({ slug: "rnx432/never", testedMinutesAgo: null });
    await seedProvider({ slug: "rnx432/recent", testedMinutesAgo: DEFAULT_INTERVAL_MINUTES - 1 });

    await scheduler.checkProviderHealth();

    expect(testedSlugs().sort()).toEqual(["rnx432/due", "rnx432/never"]);
  });

  it("the setting replaces the default: with providerHealthIntervalMinutes 5, a provider tested 6 minutes ago is due, one tested 4 minutes ago is not", async () => {
    await settings.saveSetting({ name: "providerHealthIntervalMinutes", value: 5, author: { changedBy: adminId, reason: "RNX-432 test" } });
    await seedProvider({ slug: "rnx432/six", testedMinutesAgo: 6 });
    await seedProvider({ slug: "rnx432/four", testedMinutesAgo: 4 });

    await scheduler.checkProviderHealth();

    expect(testedSlugs()).toEqual(["rnx432/six"]);
  });

  it("the setting's minimum is 5 minutes: 4 is refused and nothing is stored, 5 is accepted", async () => {
    const author = { changedBy: adminId, reason: "RNX-432 test" };

    const actualRefusal = settings.saveSetting({ name: "providerHealthIntervalMinutes", value: 4, author });
    await expect(actualRefusal).rejects.toBeInstanceOf(BadRequestException);
    const afterRefusal = await settings.getSetting("providerHealthIntervalMinutes");
    await settings.saveSetting({ name: "providerHealthIntervalMinutes", value: 5, author });

    expect(afterRefusal).toBeNull();
    expect(await settings.getSetting("providerHealthIntervalMinutes")).toBe(5);
  });

  it("stores the result and the time as the manual test does (with the provider's decrypted key and its oldest active model), and writes no audit row", async () => {
    const record = await seedProvider({ slug: "rnx432/first" });
    // Created later (the clock stands still, so it is set): the check sends the oldest active model.
    await createModel(prisma, { providerRecordId: record.id, slug: "rnx432/second", createdAt: new Date(Date.now() + MINUTE) });
    const expectedTestedAt = new Date();

    await scheduler.checkProviderHealth();

    const stored = await prisma.provider.findUniqueOrThrow({ where: { id: record.id } });
    const healthRequests = provider.requests.filter(isHealthRequest);
    expect(healthRequests.map((req) => req.body.model)).toEqual(["rnx432/first"]);
    expect(healthRequests[0].headers.authorization).toBe(`Bearer ${P_KEY}`);
    expect(stored.lastTestResult).toBe("success");
    expect(stored.lastTestedAt).toEqual(expectedTestedAt);
    expect(await prisma.adminAuditLog.count()).toBe(0);
  });

  it("a failed check stores its reason (never the key) and the provider stays active", async () => {
    const record = await seedProvider({ slug: "rnx432/failing" });
    provider.respond((_req, res) => sendJson(res, 503, { error: "upstream says no" }));

    await scheduler.checkProviderHealth();

    const stored = await prisma.provider.findUniqueOrThrow({ where: { id: record.id } });
    expect(stored.status).toBe("active");
    expect(stored.lastTestResult).toEqual(expect.any(String));
    expect(stored.lastTestResult).not.toBe("success");
    expect(stored.lastTestResult).not.toContain(P_KEY);
    expect(await prisma.adminAuditLog.count()).toBe(0);
  });

  it("an active provider without an active model is not tested", async () => {
    const record = await seedProvider({ slug: "rnx432/off", isModelActive: false });
    const before = await prisma.provider.findUniqueOrThrow({ where: { id: record.id } });

    await scheduler.checkProviderHealth();

    const after = await prisma.provider.findUniqueOrThrow({ where: { id: record.id } });
    expect(testedSlugs()).toEqual([]);
    expect(after.lastTestedAt).toEqual(before.lastTestedAt);
  });

  it("an inactive provider is not tested", async () => {
    await seedProvider({ slug: "rnx432/inactive", status: "inactive" });

    await scheduler.checkProviderHealth();

    expect(testedSlugs()).toEqual([]);
  });

  it("a provider changed during its check: the result is not stored, nothing is thrown, and the next provider is still checked", async () => {
    const changed = await seedProvider({ slug: "rnx432/changed", testedMinutesAgo: 3 * DEFAULT_INTERVAL_MINUTES });
    await seedProvider({ slug: "rnx432/next", testedMinutesAgo: 2 * DEFAULT_INTERVAL_MINUTES });
    const before = await prisma.provider.findUniqueOrThrow({ where: { id: changed.id } });
    provider.respond((req, res) => {
      if (req.body.model !== "rnx432/changed") return sendJson(res, 200, chatCompletion("from P"));
      void prisma.provider.update({ where: { id: changed.id }, data: { name: "renamed-during-check", updatedAt: new Date(Date.now() + MINUTE) } }).then(() => sendJson(res, 200, chatCompletion("from P")));
    });

    await scheduler.checkProviderHealth();

    const after = await prisma.provider.findUniqueOrThrow({ where: { id: changed.id } });
    expect(testedSlugs()).toEqual(["rnx432/changed", "rnx432/next"]);
    expect(after.name).toBe("renamed-during-check");
    expect(after.lastTestedAt).toEqual(before.lastTestedAt);
  });

  describe("RNX-433: a provider whose stored key can no longer be decrypted", () => {
    /** A provider whose last check succeeded (2 intervals ago), its key then sealed under another encryption key. */
    const seedUnreadableProvider = async (slug: string) => {
      const record = await seedProvider({ slug });
      const foreign = sealUnderAnotherKey(P_KEY);
      await prisma.provider.update({ where: { id: record.id }, data: { apiKeyCiphertext: foreign } });
      return { id: record.id, foreign };
    };
    const healthWarnings = (): string[] => warnings.filter((warning) => warning.startsWith("[providerHealth]"));

    it("AC7: the check is recorded as failed with the reason (the key cannot be decrypted), not left at the old success; nothing is sent, no audit row", async () => {
      const { id, foreign } = await seedUnreadableProvider("rnx433/unreadable");
      const expectedTestedAt = new Date();

      await scheduler.checkProviderHealth();

      const stored = await prisma.provider.findUniqueOrThrow({ where: { id } });
      expect([stored.lastTestResult, stored.lastTestedAt]).toEqual([KEY_UNREADABLE, expectedTestedAt]);
      expect(stored.status).toBe("active");
      expect(provider.requests).toEqual([]);
      expect(await prisma.adminAuditLog.count()).toBe(0);
      expect(healthWarnings()).toEqual([expect.stringContaining(`provider=${id}`)]);
      for (const text of [...warnings, stored.lastTestResult]) {
        expect(text).not.toContain(foreign);
        expect(text).not.toContain(P_KEY);
      }
    });

    it("AC8: on the following minutes it is checked again only after the interval, with one warning per check and one stored result per check", async () => {
      const { id, foreign } = await seedUnreadableProvider("rnx433/unreadable");
      const recordTest = jest.spyOn(moduleRef.get(ProviderRepository, { strict: false }), "recordTest");
      const firstCheckAt = Date.now();
      const warningsPerMinute: number[] = [];
      // Minute 0 checks it; minutes 1..60 find it tested within the interval; minute 61 is past it.
      for (let minute = 0; minute <= DEFAULT_INTERVAL_MINUTES + 1; minute++) {
        jest.setSystemTime(firstCheckAt + minute * MINUTE);
        const before = healthWarnings().length;
        await scheduler.checkProviderHealth();
        warningsPerMinute.push(healthWarnings().length - before);
      }

      const stored = await prisma.provider.findUniqueOrThrow({ where: { id } });
      const expectedPerMinute = Array(DEFAULT_INTERVAL_MINUTES + 2).fill(0);
      expectedPerMinute[0] = 1;
      expectedPerMinute[DEFAULT_INTERVAL_MINUTES + 1] = 1;
      expect(warningsPerMinute).toEqual(expectedPerMinute);
      expect(recordTest).toHaveBeenCalledTimes(2);
      expect([stored.lastTestResult, stored.lastTestedAt]).toEqual([KEY_UNREADABLE, new Date(firstCheckAt + (DEFAULT_INTERVAL_MINUTES + 1) * MINUTE)]);
      expect(provider.requests).toEqual([]);
      for (const warning of warnings) {
        expect(warning).not.toContain(foreign);
        expect(warning).not.toContain(P_KEY);
      }
    });
  });
});
