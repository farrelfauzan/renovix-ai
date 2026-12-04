import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { TestingModule } from "@nestjs/testing";
import { WebSearchService } from "./web-search.service";
import { WebSearchUsageExpiryService } from "./web-search-usage-expiry.service";
import { McpUserService } from "./mcp-user.service";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { captureLogLines } from "../../../../test/capture-log-lines";

// RNX-392: the daily delete of web search counts dated before today (UTC), on the test database with the real
// WebSearchService and AppConfigRepository. Days are written out here, not taken from the code under test.
const DAY_MS = 86_400_000;
const LIMIT = 2;
const dayOffset = (days: number): string => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

describe("RNX-392: WebSearchUsageExpiryService (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let expiry: WebSearchUsageExpiryService;
  let webSearch: WebSearchService;
  const workspaceId = randomUUID();
  const otherWorkspaceId = randomUUID();
  const userId = randomUUID();
  const otherUserId = randomUUID();

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      providers: [
        WebSearchService,
        WebSearchUsageExpiryService,
        McpUserService,
        WorkspaceService,
        WorkspaceQuotaService,
        { provide: ConfigService, useValue: new ConfigService({}) },
      ],
    }));
    expiry = moduleRef.get(WebSearchUsageExpiryService);
    webSearch = moduleRef.get(WebSearchService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ RelatedTopics: [] }), { status: 200 }));
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  const usageKey = (inWorkspaceId: string, inUserId: string, day: string): string => `web_search_usage:${inWorkspaceId}:${inUserId}:${day}`;
  const seed = (key: string, value: string) => prisma.appConfig.create({ data: { key, value } });
  const snapshot = async (): Promise<Record<string, string>> =>
    Object.fromEntries((await prisma.appConfig.findMany({ orderBy: { key: "asc" } })).map((row) => [row.key, row.value]));
  const runExpiry = async () => {
    const captured = captureLogLines();
    const actual = await expiry.expireOldUsage(new Date());
    return { actual, lines: captured.lines };
  };

  it("AC2: usage rows dated yesterday and earlier are gone; rows dated today keep their counts", async () => {
    const today = dayOffset(0);
    await seed(usageKey(workspaceId, userId, dayOffset(-1)), "5");
    await seed(usageKey(workspaceId, otherUserId, dayOffset(-40)), "7");
    await seed(usageKey(otherWorkspaceId, userId, dayOffset(-2)), "1");
    await seed(usageKey(workspaceId, userId, today), "3");
    await seed(usageKey(otherWorkspaceId, otherUserId, today), "9");

    const { actual } = await runExpiry();

    expect(await snapshot()).toEqual({ [usageKey(workspaceId, userId, today)]: "3", [usageKey(otherWorkspaceId, otherUserId, today)]: "9" });
    expect(actual).toEqual({ deleted: 3, skipped: 0 });
  });

  it("AC3: a user at the daily limit is still refused after the job ran (the count was not reset)", async () => {
    await webSearch.updatePolicy(workspaceId, { dailyLimitPerUser: LIMIT, allowedProviders: ["duckduckgo"] });
    await seed(usageKey(workspaceId, userId, dayOffset(-1)), "1");
    await seed(usageKey(workspaceId, userId, dayOffset(0)), String(LIMIT));

    await runExpiry();

    await expect(webSearch.search(userId, workspaceId, "rnx392 again")).rejects.toMatchObject({
      status: 400,
      message: `Web search daily limit reached (${LIMIT}/day).`,
    });
    expect((await snapshot())[usageKey(workspaceId, userId, dayOffset(0))]).toBe(String(LIMIT));
  });

  it("AC4: usage rows whose key has no valid date stay, and one log line names how many were skipped, with no key or id", async () => {
    const badKeys = [
      usageKey(workspaceId, userId, "not-a-date"),
      usageKey(workspaceId, userId, "2026-13-45"),
      usageKey(workspaceId, userId, "0000-00-00"),
    ];
    for (const key of badKeys) await seed(key, "4");
    await seed(usageKey(workspaceId, userId, dayOffset(-3)), "2");

    const { actual, lines } = await runExpiry();

    const stored = await snapshot();
    expect(badKeys.map((key) => stored[key])).toEqual(["4", "4", "4"]);
    expect(Object.keys(stored)).toHaveLength(3);
    expect(actual).toEqual({ deleted: 1, skipped: 3 });
    const expiryLines = lines.filter((line) => line.includes("Web search usage expiry"));
    expect(expiryLines).toEqual([expect.stringContaining("deleted=1 skipped=3")]);
    for (const secret of [workspaceId, userId, "web_search_usage", "not-a-date", "2026-13-45"]) expect(expiryLines.join("\n")).not.toContain(secret);
  });

  it("AC5: other app_configs rows (price refresh keys, policies of live workspaces, a date-ending key of another kind) are unchanged", async () => {
    await seed("price_refresh_alert_ratio", "0.25");
    await seed("tier_planning_cost_per_credit_economy", "0.001");
    await seed(`web_search_policy:${workspaceId}`, '{"maxResults":3}');
    await seed("other_job_marker:2020-01-01", "keep");
    await seed(`web_search_usage_lookalike:${workspaceId}:${userId}:2020-01-01`, "keep");
    await seed(usageKey(workspaceId, userId, dayOffset(-1)), "5");
    const expected = await snapshot();
    delete expected[usageKey(workspaceId, userId, dayOffset(-1))];

    await runExpiry();

    expect(await snapshot()).toEqual(expected);
  });
});
