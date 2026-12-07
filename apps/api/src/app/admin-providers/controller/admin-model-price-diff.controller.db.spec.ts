import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { AdminAuthModule } from "../../admin-auth/admin-auth.module";
import { REAUTH_WINDOW_MINUTES } from "../../admin-auth/config/reauth-window";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import { ProviderPriceRefreshService } from "../../config/service/provider-price-refresh.service";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminProvidersModule } from "../admin-providers.module";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { BACK_OFFICE_ORIGIN, createAdmin } from "../../../../test/admin-auth";
import { createModel, createProvider } from "../../../../test/factories";
import { FakeProviderAdapter, withFakeProvider } from "../../../../test/fake-provider";

// RNX-431: the price refresh's pending price diffs through the admin API, real HTTP (Fastify `inject`) on the test
// database. GET /admin/models/price-diff (models:read) lists them; POST .../apply and .../dismiss (models:write, a
// re-authentication within REAUTH_WINDOW_MINUTES and a required reason) decide every pending diff at once. The job's
// provider is a fake list-models (no key, no network).

const ACCESS = "rx_admin_access";
const REASON = "spec: provider price change reviewed RNX-431";
const STORED_INPUT = "0.0000001";
const STORED_OUTPUT = "0.0000002";
const NEW_INPUT = "0.0000003";

type Json = Record<string, any>;

describe("RNX-431: apply or dismiss the price refresh's pending price diffs (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  let refresh: ProviderPriceRefreshService;
  const fake = new FakeProviderAdapter();

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ imports: [AdminAuthModule, AdminProvidersModule] }, (b) => withFakeProvider(b, fake)));
    app = await createFastifyApp(moduleRef);
    refresh = moduleRef.get(ProviderPriceRefreshService, { strict: false });
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app?.close());

  /** An admin of this role with a full session, re-authenticated at `reauthAt` (now by default; null for never). */
  const signedIn = async (role: string, reauthAt: Date | null = new Date()) => {
    const admin = await createAdmin(prisma, moduleRef, { email: `${role}-${randomUUID().slice(0, 6)}@example.com`, role });
    const session = await moduleRef.get(AdminSessionService).start(admin.id, "full", "jest");
    await prisma.adminSession.update({ where: { id: session.sessionId }, data: { lastReauthAt: reauthAt } });
    return { adminId: admin.id, cookie: `${ACCESS}=${session.accessToken}` };
  };
  const call = (method: "GET" | "POST", url: string, cookie: string, payload?: object) =>
    app.inject({ method, url, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload });

  /** An OpenRouter model on a provider record, and the job run with the provider listing its input price at NEW_INPUT. */
  const recordPendingDiff = async (adminId: string) => {
    const provider = await createProvider(prisma, { createdByAdminId: adminId });
    const model = await createModel(prisma, {
      providerRecordId: provider.id,
      provider: "openrouter",
      providerId: "vendor/rise-431",
      inputPrice: STORED_INPUT,
      outputPrice: STORED_OUTPUT,
    });
    refresh.setListModeler(async () => [
      { providerId: "vendor/rise-431", inputPrice: NEW_INPUT, outputPrice: STORED_OUTPUT, cachedInputPrice: null },
    ]);
    await refresh.checkProviderPrices("openrouter");
    return model;
  };
  /** Everything a refused decision must leave as it was. */
  const snapshot = async () => ({
    models: await prisma.aiModel.findMany({ orderBy: { id: "asc" } }),
    diffs: await prisma.modelPriceDiff.findMany({ orderBy: { id: "asc" } }),
    audit: await prisma.adminAuditLog.count(),
  });
  const DECISIONS = ["apply", "dismiss"] as const;

  it("AC1: the job leaves the price; GET lists the flagged diff; apply (re-authenticated, with a reason) writes the prices and an audit row with the reason and the changed fields (D197), the diff keeping the prices", async () => {
    const { cookie, adminId } = await signedIn("operations");
    const model = await recordPendingDiff(adminId);
    expect((await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } })).inputPrice.toFixed()).toBe(STORED_INPUT);

    const listed = await call("GET", "/admin/models/price-diff", cookie);
    const applied = await call("POST", "/admin/models/price-diff/apply", cookie, { reason: REASON });

    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual([
      expect.objectContaining({
        modelId: model.id,
        slug: model.slug,
        modelName: model.modelName,
        providerId: "vendor/rise-431",
        oldInputPrice: STORED_INPUT,
        newInputPrice: NEW_INPUT,
        oldOutputPrice: STORED_OUTPUT,
        newOutputPrice: STORED_OUTPUT,
        flagged: true,
      }),
    ]);
    expect(applied.statusCode).toBe(200);
    expect(applied.json()).toEqual({ applied: 1 });
    const stored = await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } });
    expect([stored.inputPrice.toFixed(), stored.outputPrice.toFixed()]).toEqual([NEW_INPUT, STORED_OUTPUT]);
    expect(stored.priceUpdatedAt).not.toBeNull();
    const [auditRow] = await prisma.adminAuditLog.findMany({ where: { resource: "ai_model", action: "price_diff_apply" } });
    expect(auditRow).toMatchObject({ adminId, reason: REASON });
    // D197: the audit row names the model and the changed field, never a price; the decided diff keeps the prices.
    expect(auditRow.before).toEqual({ status: "pending", models: 1, slugs: model.slug });
    expect(auditRow.after).toEqual({ status: "applied", models: 1, slugs: model.slug, changedFields: "inputPrice" });
    expect(JSON.stringify([auditRow.before, auditRow.after])).not.toContain(NEW_INPUT);
    const decidedDiff = await prisma.modelPriceDiff.findFirstOrThrow({ where: { modelId: model.id } });
    expect([decidedDiff.status, decidedDiff.oldInputPrice.toFixed(), decidedDiff.newInputPrice.toFixed(), decidedDiff.decidedReason]).toEqual(["applied", STORED_INPUT, NEW_INPUT, REASON]);
    expect(await prisma.modelPriceDiff.findFirstOrThrow()).toMatchObject({ status: "applied", decidedByAdminId: adminId, decidedReason: REASON });
    expect((await call("GET", "/admin/models/price-diff", cookie)).json()).toEqual([]);
  });

  it("AC1: dismiss (re-authenticated, with a reason) leaves the prices, marks the diff dismissed and writes an audit row with the reason", async () => {
    const { cookie, adminId } = await signedIn("operations");
    const model = await recordPendingDiff(adminId);

    const res = await call("POST", "/admin/models/price-diff/dismiss", cookie, { reason: REASON });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ dismissed: 1 });
    const stored = await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } });
    expect([stored.inputPrice.toFixed(), stored.priceUpdatedAt]).toEqual([STORED_INPUT, null]);
    expect(await prisma.modelPriceDiff.findFirstOrThrow()).toMatchObject({ status: "dismissed", decidedByAdminId: adminId, decidedReason: REASON });
    const [auditRow] = await prisma.adminAuditLog.findMany({ where: { resource: "ai_model", action: "price_diff_dismiss" } });
    expect(auditRow).toMatchObject({ adminId, reason: REASON });
    expect(auditRow.after).toMatchObject({ status: "dismissed", models: 1, slugs: model.slug });
  });

  it.each(DECISIONS)("%s with nothing pending: 409, no audit row", async (decision) => {
    const { cookie } = await signedIn("operations");

    const res = await call("POST", `/admin/models/price-diff/${decision}`, cookie, { reason: REASON });

    expect(res.statusCode).toBe(409);
    expect(await prisma.adminAuditLog.count()).toBe(0);
  });

  it.each(
    DECISIONS.flatMap((decision): [string, string, "never" | "stale"][] => [
      [decision, "never re-authenticated", "never"],
      [decision, `re-authenticated ${REAUTH_WINDOW_MINUTES + 1} minutes ago (window ${REAUTH_WINDOW_MINUTES})`, "stale"],
    ]),
  )("%s, %s, with a reason: 403, nothing changes", async (decision, _case, when) => {
    const { adminId } = await signedIn("owner");
    await recordPendingDiff(adminId);
    const reauthAt = when === "stale" ? new Date(Date.now() - (REAUTH_WINDOW_MINUTES + 1) * 60_000) : null;
    const { cookie } = await signedIn("operations", reauthAt);
    const expected = await snapshot();

    const res = await call("POST", `/admin/models/price-diff/${decision}`, cookie, { reason: REASON });

    expect(res.statusCode).toBe(403);
    expect(await snapshot()).toEqual(expected);
  });

  it.each(
    DECISIONS.flatMap((decision): [string, string, Json][] => [
      [decision, "no reason", {}],
      [decision, "a whitespace-only reason", { reason: "   " }],
    ]),
  )("%s, re-authenticated, with %s: 400 naming reason, nothing changes", async (decision, _case, body) => {
    const { cookie, adminId } = await signedIn("operations");
    await recordPendingDiff(adminId);
    const expected = await snapshot();

    const res = await call("POST", `/admin/models/price-diff/${decision}`, cookie, body);

    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.details)).toEqual(["reason"]);
    expect(await snapshot()).toEqual(expected);
  });

  it.each(DECISIONS)("%s by a role without models:write (viewer, re-authenticated, with a reason): 403, nothing changes", async (decision) => {
    const { adminId } = await signedIn("owner");
    await recordPendingDiff(adminId);
    const { cookie } = await signedIn("viewer");
    const expected = await snapshot();

    const res = await call("POST", `/admin/models/price-diff/${decision}`, cookie, { reason: REASON });

    expect(res.statusCode).toBe(403);
    expect(await snapshot()).toEqual(expected);
  });

  it("GET without models:read (support) is 403; a viewer (models:read) can list", async () => {
    const { adminId } = await signedIn("owner");
    await recordPendingDiff(adminId);
    const support = await signedIn("support");
    const viewer = await signedIn("viewer");

    const refused = await call("GET", "/admin/models/price-diff", support.cookie);
    const listed = await call("GET", "/admin/models/price-diff", viewer.cookie);

    expect(refused.statusCode).toBe(403);
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toHaveLength(1);
  });
});
