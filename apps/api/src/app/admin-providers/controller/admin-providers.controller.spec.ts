import { randomBytes, randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { HOST_RESOLVER } from "../../../common/config/host-resolver.token";
import type { HostResolver } from "../../../common/types/host-resolver";
import { AdminAuthModule } from "../../admin-auth/admin-auth.module";
import { REAUTH_WINDOW_MINUTES } from "../../admin-auth/config/reauth-window";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminProvidersModule } from "../admin-providers.module";
import { ProviderKeyCryptoService } from "../service/provider-key-crypto.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { BACK_OFFICE_ORIGIN, createAdmin } from "../../../../test/admin-auth";
import { createModel, createProvider, createUser } from "../../../../test/factories";
import { FakeProviderAdapter, withFakeProvider } from "../../../../test/fake-provider";
import { fundPaidWallet } from "../../../../test/credit-funding";

// RX-177 (D148, D149): provider records and their models through the admin API, real HTTP (Fastify
// `inject`) on the test database, with the fake provider (no request leaves the machine). Obviously fake
// keys only: MARKER_KEY is a marker that must never appear in a response, a log line or an audit row.

const ACCESS = "rx_admin_access";
const MARKER_KEY = "fake-marker-key-rx177-never-real-Zq81";
const MARKER_HINT = "Zq81";
const SECOND_KEY = "fake-second-key-rx177-never-real-Wv42";
/** RNX-102a: the reason every audited write sends. */
const REASON = "spec: provider admin change RNX-102a";
/** LLM_KEY_VERSION for this file: not the default, so the stamped version is the configured one. */
const KEY_VERSION = 2;

/** RNX-445: the fake DNS of this file; no test resolves a real name. A name not listed does not resolve. */
const FAKE_HOSTS: Record<string, readonly string[]> = {
  "openrouter.ai": ["104.18.2.115"],
  localhost: ["127.0.0.1"],
  "internal-router.example": ["192.168.1.1"],
  "ula-router.example": ["fd00::1"],
  "mapped-router.example": ["::ffff:10.0.0.1"],
};
const fakeResolver: HostResolver = async (hostname) => {
  const addresses = FAKE_HOSTS[hostname];
  if (!addresses) throw new Error("ENOTFOUND");
  return addresses;
};

type Json = Record<string, any>;

describe("Provider records and their models (RX-177, Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  const fake = new FakeProviderAdapter();
  const savedKeyVersion = process.env.LLM_KEY_VERSION;
  const savedPrivateUrls = process.env.ALLOW_PRIVATE_PROVIDER_URLS;
  const output: string[] = [];

  beforeAll(async () => {
    process.env.LLM_KEY_VERSION = String(KEY_VERSION);
    // RNX-445: the specs below use fake `.invalid` base URLs, which the outbound URL guard refuses; the dev flag lets
    // them through. The RNX-445 block turns it off (and sets production mode) around its own cases.
    process.env.ALLOW_PRIVATE_PROVIDER_URLS = "true";
    ({ moduleRef, prisma } = await createTestModule({ imports: [AdminAuthModule, AdminProvidersModule] }, (b) =>
      withFakeProvider(b, fake).overrideProvider(HOST_RESOLVER).useValue(fakeResolver),
    ));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fake.setTestResult({ isSuccessful: true, reason: null });
    fake.testRequests.splice(0);
    output.splice(0);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
    if (savedKeyVersion === undefined) delete process.env.LLM_KEY_VERSION;
    else process.env.LLM_KEY_VERSION = savedKeyVersion;
    if (savedPrivateUrls === undefined) delete process.env.ALLOW_PRIVATE_PROVIDER_URLS;
    else process.env.ALLOW_PRIVATE_PROVIDER_URLS = savedPrivateUrls;
  });

  /** Captures every line written to stdout, stderr and the console (Nest's logger writes to stdout). */
  const captureOutput = () => {
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      jest.spyOn(stream, "write").mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
        output.push(String(chunk));
        return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write);
    }
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => void output.push(args.map(String).join(" ")));
    }
    // Nest's Logger, whether or not the testing logger prints it.
    for (const method of ["log", "warn", "error", "debug", "verbose", "fatal"] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation((...args: unknown[]) => void output.push(args.map(String).join(" ")));
    }
  };
  /**
   * An admin of this role with a full session, re-authenticated at `reauthAt` (now by default, so the `reauth: true`
   * routes accept it; null for never); returns the admin id and the access cookie.
   */
  const signedIn = async (role: string, reauthAt: Date | null = new Date()) => {
    const admin = await createAdmin(prisma, moduleRef, { email: `${role}-${randomUUID().slice(0, 6)}@example.com`, role });
    const session = await moduleRef.get(AdminSessionService).start(admin.id, "full", "jest");
    await prisma.adminSession.update({ where: { id: session.sessionId }, data: { lastReauthAt: reauthAt } });
    return { adminId: admin.id, cookie: `${ACCESS}=${session.accessToken}` };
  };
  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie: string, payload?: object) =>
    app.inject({ method, url, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload });
  /** An audited write (RNX-102a): the body with the required `reason` added. */
  const write = (method: "POST" | "PATCH" | "DELETE", url: string, cookie: string, payload: object = {}) =>
    call(method, url, cookie, { reason: REASON, ...payload });
  const createVia = async (cookie: string, body: Json = {}) => {
    const res = await write("POST", "/admin/providers", cookie, {
      type: "9router",
      name: `router-${randomUUID().slice(0, 6)}`,
      baseUrl: "http://fake-router.invalid/v1",
      apiKey: MARKER_KEY,
      ...body,
    });
    expect(res.statusCode).toBe(201);
    return res.json() as Json;
  };
  const modelBody = (body: Json = {}): Json => ({
    slug: `cc/fake-model-${randomUUID().slice(0, 6)}`,
    modelName: "Fake Model",
    tier: "standard",
    inputPrice: "0.000001",
    outputPrice: "0.000002",
    maxTokens: 8192,
    active: true,
    ...body,
  });
  /** The stored row of a live provider (PrismaService hides deleted ones). */
  const storedProvider = (id: string) => prisma.provider.findFirstOrThrow({ where: { id } });
  /** deleted_at of any provider row, deleted or not (raw SQL is not filtered). */
  const deletedAtOf = async (id: string) =>
    (await prisma.$queryRaw<{ deleted_at: Date | null }[]>`SELECT deleted_at FROM providers WHERE id = ${id}`)[0].deleted_at;
  const reveal = (ciphertext: string) => moduleRef.get(ProviderKeyCryptoService, { strict: false }).reveal(ciphertext);
  /** A key sealed under another LLM_KEY_ENCRYPTION_KEY, as if the encryption key changed after it was stored. */
  const sealUnderAnotherKey = (apiKey: string) => {
    const current = process.env.LLM_KEY_ENCRYPTION_KEY;
    process.env.LLM_KEY_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    try {
      return new ProviderKeyCryptoService().seal(apiKey).ciphertext;
    } finally {
      process.env.LLM_KEY_ENCRYPTION_KEY = current;
    }
  };
  const auditRows = (action?: string) =>
    prisma.adminAuditLog.findMany({ where: { resource: "provider", ...(action && { action }) }, orderBy: { createdAt: "asc" } });

  describe("AC1: the key is never shown", () => {
    it("responses show only hasApiKey and the last 4 characters; the column decrypts to the key; no log line or audit row holds it", async () => {
      captureOutput();
      const { cookie } = await signedIn("owner");

      const created = await createVia(cookie);
      const listed = await call("GET", "/admin/providers", cookie);
      const one = await call("GET", `/admin/providers/${created.id}`, cookie);
      const tested = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const renamed = await write("PATCH", `/admin/providers/${created.id}`, cookie, { name: "renamed" });

      const row = await storedProvider(created.id);
      expect(created).toEqual(
        expect.objectContaining({ type: "9router", status: "inactive", hasApiKey: true, apiKeyHint: MARKER_HINT, modelCount: 0 }),
      );
      expect(Object.keys(created).sort()).toEqual(
        ["apiKeyHint", "baseUrl", "createdAt", "hasApiKey", "id", "lastTestResult", "lastTestedAt", "modelCount", "name", "status", "type", "updatedAt"].sort(),
      );
      for (const body of [JSON.stringify(created), listed.body, one.body, tested.body, renamed.body]) {
        expect(body).not.toContain(MARKER_KEY);
        expect(body).not.toContain(row.apiKeyCiphertext);
      }
      expect(one.json()).toEqual({ ...created, updatedAt: expect.any(String) });
      expect(reveal(row.apiKeyCiphertext)).toBe(MARKER_KEY);
      expect(row.apiKeyCiphertext).not.toContain(MARKER_KEY);
      expect(row.credentialKeyVersion).toBe(KEY_VERSION);
      expect(fake.testRequests).toEqual([{ baseUrl: "http://fake-router.invalid/v1", apiKey: MARKER_KEY, slug: "cc/claude-sonnet-5" }]);
      const audit = await auditRows();
      expect(audit.map((entry) => entry.action)).toEqual(["create", "test", "update"]);
      for (const entry of audit) {
        expect(JSON.stringify(entry)).not.toContain(MARKER_KEY);
        expect(JSON.stringify([entry.before, entry.after])).not.toContain(MARKER_HINT);
      }
      expect(output.some((line) => line.includes("[testConnection] host=fake-router.invalid"))).toBe(true);
      expect(output.filter((line) => line.includes(MARKER_KEY) || line.includes(row.apiKeyCiphertext))).toEqual([]);
    });

    it("the audit names the changed fields only, with no value, secret or not (D197)", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie, { name: "before-name" });

      await write("PATCH", `/admin/providers/${created.id}`, cookie, { name: "after-name" });
      await write("PATCH", `/admin/providers/${created.id}`, cookie, { baseUrl: "http://moved-router.invalid/v1", apiKey: SECOND_KEY });

      const [create, rename, move] = await auditRows();
      expect(create.before).toEqual({ providerId: created.id });
      expect(create.after).toEqual({ providerId: created.id, changedFields: "type,name,baseUrl,status,apiKey" });
      expect(rename.before).toEqual({ providerId: created.id });
      expect(rename.after).toEqual({ providerId: created.id, changedFields: "name" });
      expect(move.after).toEqual({ providerId: created.id, changedFields: "baseUrl,apiKey" });
      const audited = JSON.stringify(await auditRows());
      for (const value of ["before-name", "after-name", "fake-router.invalid", "moved-router.invalid", MARKER_KEY, SECOND_KEY]) {
        expect(audited).not.toContain(value);
      }
    });
  });

  describe("AC2: the key is kept, or rotated", () => {
    it("a PATCH without a key keeps the stored key; a PATCH with K2 stores K2 and the audit names apiKey without its value", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      const original = await storedProvider(created.id);

      const kept = await write("PATCH", `/admin/providers/${created.id}`, cookie, { name: "kept-key" });
      const afterKeep = await storedProvider(created.id);
      const rotated = await write("PATCH", `/admin/providers/${created.id}`, cookie, { apiKey: SECOND_KEY });
      const afterRotate = await storedProvider(created.id);

      expect(kept.statusCode).toBe(200);
      expect(afterKeep.apiKeyCiphertext).toBe(original.apiKeyCiphertext);
      expect(reveal(afterKeep.apiKeyCiphertext)).toBe(MARKER_KEY);
      expect(rotated.statusCode).toBe(200);
      expect(rotated.json().apiKeyHint).toBe("Wv42");
      expect(rotated.body).not.toContain(SECOND_KEY);
      expect(afterRotate.apiKeyCiphertext).not.toBe(original.apiKeyCiphertext);
      expect(reveal(afterRotate.apiKeyCiphertext)).toBe(SECOND_KEY);
      expect(afterRotate.credentialKeyVersion).toBe(KEY_VERSION);
      const rotation = (await auditRows("update"))[1];
      expect(rotation.after).toEqual({ providerId: created.id, changedFields: "apiKey" });
      expect(JSON.stringify(rotation)).not.toContain(SECOND_KEY);
      expect(JSON.stringify([rotation.before, rotation.after])).not.toContain("Wv42");
    });

    it("a type change is refused with 400 and nothing changes", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);

      const res = await write("PATCH", `/admin/providers/${created.id}`, cookie, { type: "openai_compatible" });

      expect(res.statusCode).toBe(400);
      expect((await storedProvider(created.id)).type).toBe("nine_router");
      expect(await auditRows("update")).toEqual([]);
    });

    it("PATCH may set status inactive at any time, but never active (activation is its own route)", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      await write("POST", `/admin/providers/${created.id}/activate`, cookie);

      const toActive = await write("PATCH", `/admin/providers/${created.id}`, cookie, { status: "active" });
      const toInactive = await write("PATCH", `/admin/providers/${created.id}`, cookie, { status: "inactive" });

      expect(toActive.statusCode).toBe(400);
      expect(toInactive.statusCode).toBe(200);
      expect(toInactive.json().status).toBe("inactive");
    });
  });

  describe("AC3: test, then activate", () => {
    it("a new provider is inactive and activate answers 409 until a test succeeds", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);

      const early = await write("POST", `/admin/providers/${created.id}/activate`, cookie);
      fake.setTestResult({ isSuccessful: false, reason: "The provider answered 401: the key was refused" });
      const failed = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const afterFailure = await write("POST", `/admin/providers/${created.id}/activate`, cookie);
      fake.setTestResult({ isSuccessful: true, reason: null });
      const passed = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const activated = await write("POST", `/admin/providers/${created.id}/activate`, cookie);

      expect(created.status).toBe("inactive");
      expect(early.statusCode).toBe(409);
      expect(failed.statusCode).toBe(200);
      expect(failed.json()).toEqual({ isSuccessful: false, reason: "The provider answered 401: the key was refused", testedAt: expect.any(String) });
      expect(afterFailure.statusCode).toBe(409);
      expect(passed.statusCode).toBe(200);
      expect(passed.json()).toEqual({ isSuccessful: true, reason: null, testedAt: expect.any(String) });
      expect(activated.statusCode).toBe(200);
      expect(activated.json().status).toBe("active");
      expect((await storedProvider(created.id)).status).toBe("active");
    });

    it("a failed test stores its reason; each test writes its own audit row", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      fake.setTestResult({ isSuccessful: false, reason: "No answer within 15 seconds" });

      await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });

      const row = await storedProvider(created.id);
      expect(row.lastTestResult).toBe("No answer within 15 seconds");
      expect(row.lastTestedAt).toBeInstanceOf(Date);
      const [testRow] = await auditRows("test");
      expect(testRow.after).toEqual({ providerId: created.id, changedFields: "lastTestedAt,lastTestResult" });
    });

    // D197 (review B1): a new base URL needs the key again, or the stored key would go to the new URL on the next test.
    it("a PATCH with a base URL but no key is a 400: nothing changes and nothing is audited", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      const auditBefore = (await auditRows()).length;

      const refused = await write("PATCH", `/admin/providers/${created.id}`, cookie, { baseUrl: "https://attacker.invalid/v1" });

      expect(refused.statusCode).toBe(400);
      expect((await storedProvider(created.id)).baseUrl).toBe("http://fake-router.invalid/v1");
      expect(await auditRows()).toHaveLength(auditBefore);
    });

    it.each([
      ["a base URL change (with its key, D197)", { baseUrl: "http://other-router.invalid/v1", apiKey: SECOND_KEY }],
      ["a key change", { apiKey: SECOND_KEY }],
    ])("a successful test followed by %s makes activate answer 409 again", async (_label, change) => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });

      const patched = await write("PATCH", `/admin/providers/${created.id}`, cookie, change);
      const activate = await write("POST", `/admin/providers/${created.id}/activate`, cookie);

      expect(patched.json()).toEqual(expect.objectContaining({ lastTestedAt: null, lastTestResult: null }));
      expect(activate.statusCode).toBe(409);
      expect((await storedProvider(created.id)).status).toBe("inactive");
    });

    // D195: a design decision the ticket does not state. A key or base URL change on an ACTIVE provider sets it
    // inactive (as well as clearing the test), so it must be tested and activated again.
    it.each([
      ["a base URL change (with its key, D197)", { baseUrl: "http://other-router.invalid/v1", apiKey: SECOND_KEY }, "inactive"],
      ["a key change", { apiKey: SECOND_KEY }, "inactive"],
      ["a name-only change (control)", { name: "Renamed router" }, "active"],
    ])("an active provider after %s is %s", async (_label, change, expectedStatus) => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const activated = await write("POST", `/admin/providers/${created.id}/activate`, cookie);

      const patched = await write("PATCH", `/admin/providers/${created.id}`, cookie, change);
      const reactivated = await write("POST", `/admin/providers/${created.id}/activate`, cookie);

      expect(activated.statusCode).toBe(200);
      expect(patched.statusCode).toBe(200);
      expect(patched.json().status).toBe(expectedStatus);
      expect((await storedProvider(created.id)).status).toBe(expectedStatus);
      // Deactivated: activate answers 409 until a new test succeeds. Control: still tested, activate is allowed.
      expect(reactivated.statusCode).toBe(expectedStatus === "inactive" ? 409 : 200);
    });

    it("a test writes no usage log, reserves no credits and makes no chat request", async () => {
      const { cookie } = await signedIn("owner");
      // RNX-186: was User.balance 10 and no Transaction row; the credits are on the ledger now.
      const user = await createUser(prisma);
      await fundPaidWallet(prisma, user.id, 10);
      const created = await createVia(cookie);

      const res = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });

      expect(res.statusCode).toBe(200);
      expect(await prisma.usageLog.count()).toBe(0);
      expect(await prisma.creditReservation.count()).toBe(0);
      expect(await prisma.creditLedgerEntry.count({ where: { memberUserId: user.id, type: { not: "bonus" } } })).toBe(0);
      expect(fake.requests).toEqual([]);
    });

    it("a test of an unknown or deleted provider is a 404; a bad slug is a 400", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const deleted = await createProvider(prisma, { createdByAdminId: adminId, deletedAt: new Date() });

      const unknown = await call("POST", `/admin/providers/${randomUUID()}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const gone = await call("POST", `/admin/providers/${deleted.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      const created = await createVia(cookie);
      const badSlug = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "-bad slug" });

      expect([unknown.statusCode, gone.statusCode, badSlug.statusCode]).toEqual([404, 404, 400]);
      expect(fake.testRequests).toEqual([]);
    });

    // Review NIT 1: the key was sent, so the attempt is audited even when its result is not stored.
    it("a provider changed during its test is a 409, nothing is stored, and the attempt is audited as a conflict", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      jest.spyOn(fake, "testConnection").mockImplementation(async (target) => {
        fake.testRequests.push(target);
        await prisma.provider.update({ where: { id: created.id }, data: { name: "renamed-during-test" } });
        return { isSuccessful: true, reason: null };
      });

      const res = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });

      expect(res.statusCode).toBe(409);
      expect(fake.testRequests).toHaveLength(1);
      const row = await storedProvider(created.id);
      expect([row.lastTestedAt, row.lastTestResult]).toEqual([null, null]);
      const tests = await auditRows("test");
      expect(tests.map((entry) => [entry.before, entry.after])).toEqual([
        [{ providerId: created.id }, { providerId: created.id, changedFields: "", conflict: true }],
      ]);
    });

    // Review NIT 7: 409, not 500. The request is valid; the stored key conflicts with the current encryption key.
    it("a stored key sealed under another LLM_KEY_ENCRYPTION_KEY is a 409 on test: nothing sent, nothing changed, nothing leaked", async () => {
      captureOutput();
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      const foreign = sealUnderAnotherKey(MARKER_KEY);
      await prisma.provider.update({ where: { id: created.id }, data: { apiKeyCiphertext: foreign } });
      const before = await storedProvider(created.id);

      const res = await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });

      expect(res.statusCode).toBe(409);
      expect(res.json().message).toBe("the stored key can't be decrypted with the current LLM_KEY_ENCRYPTION_KEY; re-enter the key");
      expect(await storedProvider(created.id)).toEqual(before);
      expect(fake.testRequests).toEqual([]);
      expect(await auditRows("test")).toEqual([]);
      for (const text of [res.body, ...output]) {
        expect(text).not.toContain(foreign);
        expect(text).not.toContain(MARKER_KEY);
      }
    });
  });

  // Review NIT 6.
  describe("unknown or deleted provider on PATCH and activate", () => {
    it("PATCH /:id and POST /:id/activate answer 404 and write nothing", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const deleted = await createProvider(prisma, { createdByAdminId: adminId, deletedAt: new Date(), lastTestResult: "success" });

      const statuses = [];
      for (const id of [randomUUID(), deleted.id]) {
        statuses.push((await write("PATCH", `/admin/providers/${id}`, cookie, { name: "revived" })).statusCode);
        statuses.push((await write("POST", `/admin/providers/${id}/activate`, cookie)).statusCode);
      }

      expect(statuses).toEqual([404, 404, 404, 404]);
      const [row] = await prisma.$queryRaw<{ name: string; status: string }[]>`SELECT name, status::text FROM providers WHERE id = ${deleted.id}`;
      expect(row).toEqual({ name: deleted.name, status: "inactive" });
      expect(await prisma.adminAuditLog.count()).toBe(0);
    });
  });

  describe("AC5: model count", () => {
    it("provider A with 3 models (2 active, 1 inactive) shows 3, provider B with none shows 0", async () => {
      const { cookie, adminId } = await signedIn("owner");
      // RNX-213: A and B in the same millisecond with B's id sorting first, the case that made this test flaky
      // (findLive orders by createdAt, then by the random id).
      const sameMillisecond = new Date("2026-10-14T08:00:00.000Z");
      const providerA = await createProvider(prisma, { createdByAdminId: adminId, name: "A", id: "ffffffff-ffff-4fff-bfff-ffffffffffff", createdAt: sameMillisecond });
      const providerB = await createProvider(prisma, { createdByAdminId: adminId, name: "B", id: "00000000-0000-4000-8000-000000000000", createdAt: sameMillisecond });
      await createModel(prisma, { providerRecordId: providerA.id });
      await createModel(prisma, { providerRecordId: providerA.id });
      await createModel(prisma, { providerRecordId: providerA.id, active: false });

      const res = await call("GET", "/admin/providers", cookie);

      expect(res.statusCode).toBe(200);
      // RNX-213: compared sorted by name; the list order of same-millisecond rows is not what this test checks.
      const counts = res.json().map((provider: Json) => [provider.name, provider.modelCount]);
      expect([...counts].sort(([a], [b]) => String(a).localeCompare(String(b)))).toEqual([
        ["A", 3],
        ["B", 0],
      ]);
      expect((await call("GET", `/admin/providers/${providerB.id}`, cookie)).json().modelCount).toBe(0);
    });
  });

  describe("AC6: models nested under their provider", () => {
    it("GET /A/models lists m and none of B's; PATCH /B/models/m is a 404 and m is unchanged", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const providerA = await createProvider(prisma, { createdByAdminId: adminId });
      const providerB = await createProvider(prisma, { createdByAdminId: adminId });
      const created = await write("POST", `/admin/providers/${providerA.id}/models`, cookie, modelBody({ slug: "cc/model-m" }));
      const other = await createModel(prisma, { providerRecordId: providerB.id, slug: "cc/model-n" });
      const m = created.json();

      const listA = await call("GET", `/admin/providers/${providerA.id}/models`, cookie);
      const crossPatch = await write("PATCH", `/admin/providers/${providerB.id}/models/${m.id}`, cookie, { modelName: "hijacked" });
      const ownPatch = await write("PATCH", `/admin/providers/${providerA.id}/models/${m.id}`, cookie, { active: false });

      expect(created.statusCode).toBe(201);
      expect(m).toEqual(
        expect.objectContaining({ providerRecordId: providerA.id, slug: "cc/model-m", inputPrice: "0.000001", cachedInputPrice: null, active: true }),
      );
      expect(listA.json().map((model: Json) => model.slug)).toEqual(["cc/model-m"]);
      expect(listA.body).not.toContain(other.id);
      expect(crossPatch.statusCode).toBe(404);
      expect(ownPatch.statusCode).toBe(200);
      const stored = await prisma.aiModel.findUniqueOrThrow({ where: { id: m.id } });
      expect(stored.modelName).toBe("Fake Model");
      expect(stored.active).toBe(false);
    });

    it("RX-177 pin (D149 option B): a model created through the API stores provider_id = '' and provider is not written", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });

      const created = await write("POST", `/admin/providers/${provider.id}/models`, cookie, modelBody());

      const [row] = await prisma.$queryRaw<{ provider_id: string; provider: string; provider_record_id: string }[]>`
        SELECT provider_id, provider, provider_record_id FROM ai_models WHERE id = ${created.json().id}`;
      expect(row).toEqual({ provider_id: "", provider: "openrouter", provider_record_id: provider.id });
      expect(created.json()).not.toHaveProperty("providerId");
      expect(created.json()).not.toHaveProperty("provider");
    });

    it("model writes are audited with the changed fields", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const m = (await write("POST", `/admin/providers/${provider.id}/models`, cookie, modelBody({ slug: "cc/audited" }))).json();

      await write("PATCH", `/admin/providers/${provider.id}/models/${m.id}`, cookie, { active: false, tier: "standard" });

      const rows = await prisma.adminAuditLog.findMany({ where: { resource: "ai_model" }, orderBy: { createdAt: "asc" } });
      expect(rows.map((row) => row.action)).toEqual(["create", "update"]);
      expect(rows[0].after).toEqual(expect.objectContaining({ providerId: provider.id, modelId: m.id, changedFields: expect.stringContaining("slug") }));
      expect(JSON.stringify(rows)).not.toContain("cc/audited");
      expect(rows[1].before).toEqual({ providerId: provider.id, modelId: m.id });
      expect(rows[1].after).toEqual({ providerId: provider.id, modelId: m.id, changedFields: "active" });
    });
  });

  describe("AC7: permissions", () => {
    /** Every write route, against a real provider and model. */
    const writes = (providerId: string, modelId: string): [string, "POST" | "PATCH" | "DELETE", string, object?][] => [
      ["create provider", "POST", "/admin/providers", { type: "9router", name: "x", baseUrl: "http://x.invalid", apiKey: MARKER_KEY, reason: REASON }],
      ["update provider", "PATCH", `/admin/providers/${providerId}`, { name: "y", reason: REASON }],
      ["test provider", "POST", `/admin/providers/${providerId}/test`, { slug: "cc/x" }],
      ["activate provider", "POST", `/admin/providers/${providerId}/activate`, { reason: REASON }],
      ["delete provider", "DELETE", `/admin/providers/${providerId}`, { reason: REASON }],
      ["create model", "POST", `/admin/providers/${providerId}/models`, { ...modelBody(), reason: REASON }],
      ["update model", "PATCH", `/admin/providers/${providerId}/models/${modelId}`, { active: false, reason: REASON }],
    ];

    it("a staff user without the write permissions (viewer) gets 403 on every write and can read", async () => {
      const { adminId } = await signedIn("owner");
      const { cookie } = await signedIn("viewer");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const model = await createModel(prisma, { providerRecordId: provider.id });

      const statuses: Record<string, number> = {};
      for (const [label, method, url, payload] of writes(provider.id, model.id)) {
        statuses[label] = (await call(method, url, cookie, payload)).statusCode;
      }
      const reads = [
        (await call("GET", "/admin/providers", cookie)).statusCode,
        (await call("GET", `/admin/providers/${provider.id}/models`, cookie)).statusCode,
      ];

      expect(Object.values(statuses).every((status) => status === 403)).toBe(true);
      expect(Object.keys(statuses)).toHaveLength(7);
      expect(reads).toEqual([200, 200]);
      expect(fake.testRequests).toEqual([]);
      expect(await prisma.provider.count()).toBe(1);
      expect(await prisma.adminAuditLog.count()).toBe(0);
    });

    it("operations (models:write, no providers permission) gets 403 on provider reads and writes", async () => {
      const { adminId } = await signedIn("owner");
      const { cookie } = await signedIn("operations");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const model = await createModel(prisma, { providerRecordId: provider.id });

      const providerWrites = writes(provider.id, model.id).slice(0, 5);
      const statuses = [];
      for (const [, method, url, payload] of providerWrites) statuses.push((await call(method, url, cookie, payload)).statusCode);
      statuses.push((await call("GET", "/admin/providers", cookie)).statusCode);
      statuses.push((await call("GET", `/admin/providers/${provider.id}`, cookie)).statusCode);

      expect(statuses).toEqual([403, 403, 403, 403, 403, 403, 403]);
    });

    it("the support role gets 403 on GET too", async () => {
      const { adminId } = await signedIn("owner");
      const { cookie } = await signedIn("support");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });

      const statuses = [
        (await call("GET", "/admin/providers", cookie)).statusCode,
        (await call("GET", `/admin/providers/${provider.id}`, cookie)).statusCode,
        (await call("GET", `/admin/providers/${provider.id}/models`, cookie)).statusCode,
      ];

      expect(statuses).toEqual([403, 403, 403]);
    });
  });

  describe("AC8: model validation", () => {
    it.each([
      ["a slug that fails the pattern (leading dash)", { slug: "-model" }],
      ["a slug with a space", { slug: "cc/model x" }],
      ["a slug longer than 128 characters", { slug: `a${"b".repeat(128)}` }],
      ["a tier outside MODEL_TIERS", { tier: "ultra" }],
      ["no active field (no silent default)", { active: undefined }],
      ["a price that is not a decimal string", { inputPrice: 0.000001 }],
    ])("%s is a 400 and nothing is written", async (_label, change) => {
      const { cookie, adminId } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });

      const res = await write("POST", `/admin/providers/${provider.id}/models`, cookie, modelBody(change));

      expect(res.statusCode).toBe(400);
      expect(await prisma.aiModel.count()).toBe(0);
    });

    it("a slug that exists on any provider is a 409", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const providerA = await createProvider(prisma, { createdByAdminId: adminId });
      const providerB = await createProvider(prisma, { createdByAdminId: adminId });
      await createModel(prisma, { providerRecordId: providerA.id, slug: "cc/shared" });

      const res = await write("POST", `/admin/providers/${providerB.id}/models`, cookie, modelBody({ slug: "cc/shared" }));

      expect(res.statusCode).toBe(409);
      expect(await prisma.aiModel.count({ where: { providerRecordId: providerB.id } })).toBe(0);
    });

    it("a PATCH that changes the slug is refused (400) and the slug stays", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const model = await createModel(prisma, { providerRecordId: provider.id, slug: "cc/fixed" });

      const res = await write("PATCH", `/admin/providers/${provider.id}/models/${model.id}`, cookie, { slug: "cc/renamed" });

      expect(res.statusCode).toBe(400);
      expect((await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } })).slug).toBe("cc/fixed");
    });

    it("an unknown or deleted provider id is a 404 on every model route", async () => {
      const { cookie, adminId } = await signedIn("owner");
      const deleted = await createProvider(prisma, { createdByAdminId: adminId, deletedAt: new Date() });
      const model = await createModel(prisma, { providerRecordId: deleted.id, active: false });

      const statuses = [];
      for (const providerId of [randomUUID(), deleted.id]) {
        statuses.push((await call("GET", `/admin/providers/${providerId}/models`, cookie)).statusCode);
        statuses.push((await write("POST", `/admin/providers/${providerId}/models`, cookie, modelBody())).statusCode);
        statuses.push((await write("PATCH", `/admin/providers/${providerId}/models/${model.id}`, cookie, { active: true })).statusCode);
      }

      expect(statuses).toEqual([404, 404, 404, 404, 404, 404]);
      expect(await prisma.aiModel.count()).toBe(1);
    });
  });

  describe("AC9: delete", () => {
    it("with an active model DELETE is a 409; once deactivated, deletedAt is set and the provider disappears from GET", async () => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie, { name: "to-delete" });
      const m = (await write("POST", `/admin/providers/${created.id}/models`, cookie, modelBody())).json();

      const refused = await write("DELETE", `/admin/providers/${created.id}`, cookie);
      await write("PATCH", `/admin/providers/${created.id}/models/${m.id}`, cookie, { active: false });
      const deleted = await write("DELETE", `/admin/providers/${created.id}`, cookie);
      const list = await call("GET", "/admin/providers", cookie);
      const one = await call("GET", `/admin/providers/${created.id}`, cookie);
      const again = await write("DELETE", `/admin/providers/${created.id}`, cookie);

      expect(refused.statusCode).toBe(409);
      expect(deleted.statusCode).toBe(204);
      expect(await deletedAtOf(created.id)).toBeInstanceOf(Date);
      expect(list.json()).toEqual([]);
      expect(one.statusCode).toBe(404);
      expect(again.statusCode).toBe(404);
      expect((await auditRows("delete")).map((row) => row.after)).toEqual([{ providerId: created.id, changedFields: "deleted" }]);
    });

    it("a name is unique among live providers only: a duplicate live name is a 409, a deleted one's name is free", async () => {
      const { cookie } = await signedIn("owner");
      const first = await createVia(cookie, { name: "same-name" });

      const duplicate = await write("POST", "/admin/providers", cookie, {
        type: "openai_compatible",
        name: "same-name",
        baseUrl: "https://fake-openai.invalid/v1",
        apiKey: SECOND_KEY,
      });
      await write("DELETE", `/admin/providers/${first.id}`, cookie);
      const reused = await createVia(cookie, { name: "same-name" });

      expect(duplicate.statusCode).toBe(409);
      expect(reused.id).not.toBe(first.id);
    });
  });

  describe("RNX-179 AC3: fallback models through PATCH /admin/providers/:id/models/:modelId (D149: same tier or lower)", () => {
    /** M (standard) on provider P1 and a model on provider P2 of `tier`. */
    const twoModels = async (fallbackTier: string) => {
      const { cookie, adminId } = await signedIn("owner");
      const p1 = await createProvider(prisma, { createdByAdminId: adminId });
      const p2 = await createProvider(prisma, { createdByAdminId: adminId });
      const m = await createModel(prisma, { providerRecordId: p1.id, slug: "cc/x", tier: "standard" });
      const f = await createModel(prisma, { providerRecordId: p2.id, slug: "y", tier: fallbackTier });
      const setFallbacks = (fallbackModelIds: string[]) =>
        write("PATCH", `/admin/providers/${p1.id}/models/${m.id}`, cookie, { fallbackModelIds });
      return { p1, m, f, setFallbacks, cookie };
    };
    const storedFallbacks = (modelId: string) =>
      prisma.aiModelFallback.findMany({ where: { modelId }, orderBy: { position: "asc" } });

    it("negative: M standard, F premium → 400 naming the tiers, nothing stored", async () => {
      const { m, f, setFallbacks } = await twoModels("premium");

      const res = await setFallbacks([f.id]);

      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe("A fallback model must be in the model's tier (standard) or a lower one; it is premium");
      expect(await storedFallbacks(m.id)).toEqual([]);
    });

    it("control: F standard → 200, stored at position 0, shown on the model and audited", async () => {
      const { p1, m, f, setFallbacks, cookie } = await twoModels("standard");

      const res = await setFallbacks([f.id]);
      const listed = await call("GET", `/admin/providers/${p1.id}/models`, cookie);

      expect(res.statusCode).toBe(200);
      expect(res.json().fallbackModelIds).toEqual([f.id]);
      expect((await storedFallbacks(m.id)).map((row) => [row.fallbackModelId, row.position])).toEqual([[f.id, 0]]);
      expect(listed.json().find((model: Json) => model.id === m.id).fallbackModelIds).toEqual([f.id]);
      const [audit] = await prisma.adminAuditLog.findMany({ where: { resource: "ai_model", action: "update" } });
      expect(audit.after).toEqual({ providerId: p1.id, modelId: m.id, changedFields: "fallbackModelIds" });
    });

    it("control: a lower tier is accepted; [] removes the list", async () => {
      const { m, f, setFallbacks } = await twoModels("standard");
      await prisma.aiModel.update({ where: { id: m.id }, data: { tier: "advanced" } });

      const accepted = await setFallbacks([f.id]);
      const cleared = await setFallbacks([]);

      expect([accepted.statusCode, cleared.statusCode]).toEqual([200, 200]);
      expect(await storedFallbacks(m.id)).toEqual([]);
    });

    it("negative: the tier is checked against the model's tier after the same PATCH (tier lowered to standard, F advanced → 400)", async () => {
      const { p1, m, f, cookie } = await twoModels("advanced");
      await prisma.aiModel.update({ where: { id: m.id }, data: { tier: "advanced" } });

      const res = await write("PATCH", `/admin/providers/${p1.id}/models/${m.id}`, cookie, { tier: "standard", fallbackModelIds: [f.id] });

      expect(res.statusCode).toBe(400);
      expect((await prisma.aiModel.findUniqueOrThrow({ where: { id: m.id } })).tier).toBe("advanced");
      expect(await storedFallbacks(m.id)).toEqual([]);
    });

    it.each([
      ["the model itself", (ids: { m: string; f: string }) => [ids.m], "A model cannot be its own fallback"],
      ["an id of no model", () => ["5f0c8a52-2c1e-4b8e-9a8e-1d2f3a4b5c6d"], "A fallback model does not exist"],
    ])("negative: %s → 400, nothing stored", async (_label, fallbackIds, message) => {
      const { m, f, setFallbacks } = await twoModels("standard");

      const res = await setFallbacks(fallbackIds({ m: m.id, f: f.id }));

      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(message);
      expect(await storedFallbacks(m.id)).toEqual([]);
    });

    it.each([
      ["a duplicate id", (f: string) => [f, f]],
      ["an id that is not a uuid", () => ["y"]],
      ["six fallbacks", (f: string) => [f, ...Array.from({ length: 5 }, () => randomUUID())]],
    ])("negative (Zod): %s → 400, nothing stored", async (_label, fallbackIds) => {
      const { m, f, setFallbacks } = await twoModels("standard");

      const res = await setFallbacks(fallbackIds(f.id));

      expect(res.statusCode).toBe(400);
      expect(await storedFallbacks(m.id)).toEqual([]);
    });
  });

  // RNX-102a: create, key rotation (PATCH), activate and delete need a re-authentication within REAUTH_WINDOW_MINUTES;
  // every provider and model write takes a required reason, stored on its audit row. Each gated route is a control for
  // the others: with a fresh re-authentication and a reason it goes through.
  describe("RNX-102a: re-authentication and a reason on provider and model writes", () => {
    const THIRD_KEY = "fake-third-key-rnx102a-never-real-Pk37";
    const gated = {
      "provider create": {
        method: "POST",
        url: (_id: string) => "/admin/providers",
        body: { type: "openai_compatible", name: "gated-new", baseUrl: "https://fake-openai.invalid/v1", apiKey: THIRD_KEY },
        status: 201,
        action: "create",
      },
      "key rotation (PATCH with apiKey)": { method: "PATCH", url: (id: string) => `/admin/providers/${id}`, body: { apiKey: THIRD_KEY }, status: 200, action: "update" },
      activate: { method: "POST", url: (id: string) => `/admin/providers/${id}/activate`, body: {}, status: 200, action: "activate" },
      delete: { method: "DELETE", url: (id: string) => `/admin/providers/${id}`, body: {}, status: 204, action: "delete" },
    } as const;
    type GatedLabel = keyof typeof gated;
    const GATED = Object.keys(gated) as GatedLabel[];
    /** Every provider row with every column (ciphertext, status, deleted_at), deleted or not: raw SQL is not filtered. */
    const allProviderRows = () => prisma.$queryRaw<Json[]>`SELECT * FROM providers ORDER BY id`;
    /** A tested, inactive provider with no model, made by a re-authenticated owner: every gated route would go through. */
    const testedProvider = async (): Promise<string> => {
      const { cookie } = await signedIn("owner");
      const created = await createVia(cookie);
      await call("POST", `/admin/providers/${created.id}/test`, cookie, { slug: "cc/claude-sonnet-5" });
      return created.id;
    };
    const send = (label: GatedLabel, id: string, cookie: string, extra: Json) =>
      call(gated[label].method, gated[label].url(id), cookie, { ...gated[label].body, ...extra });

    it.each(
      GATED.flatMap((label): [GatedLabel, string, "never" | "stale"][] => [
        [label, "never re-authenticated", "never"],
        [label, `re-authenticated ${REAUTH_WINDOW_MINUTES + 1} minutes ago (window ${REAUTH_WINDOW_MINUTES})`, "stale"],
      ]),
    )("AC1 %s, %s, with a reason: 403, no provider row changes, no audit row", async (label, _case, when) => {
      const id = await testedProvider();
      const reauthAt = when === "stale" ? new Date(Date.now() - (REAUTH_WINDOW_MINUTES + 1) * 60_000) : null;
      const { cookie } = await signedIn("owner", reauthAt);
      const rowsBefore = await allProviderRows();
      const auditBefore = await prisma.adminAuditLog.count();

      const res = await send(label, id, cookie, { reason: REASON });

      expect(res.statusCode).toBe(403);
      expect(await allProviderRows()).toEqual(rowsBefore);
      expect(await prisma.adminAuditLog.count()).toBe(auditBefore);
    });

    it.each(
      GATED.flatMap((label): [GatedLabel, string, Json][] => [
        [label, "no reason", {}],
        [label, "a whitespace-only reason", { reason: "   " }],
      ]),
    )("AC1 %s, re-authenticated, with %s: 400 naming reason, no provider row changes, no audit row", async (label, _case, extra) => {
      const id = await testedProvider();
      const { cookie } = await signedIn("owner");
      const rowsBefore = await allProviderRows();
      const auditBefore = await prisma.adminAuditLog.count();

      const res = await send(label, id, cookie, extra);

      expect(res.statusCode).toBe(400);
      expect(Object.keys(res.json().error.details)).toEqual(["reason"]);
      expect(await allProviderRows()).toEqual(rowsBefore);
      expect(await prisma.adminAuditLog.count()).toBe(auditBefore);
    });

    it.each(GATED)(
      "AC1 %s, re-authenticated, with a reason: done; the audit row carries the reason; the plain key is in no response, log line or audit row",
      async (label) => {
        captureOutput();
        const id = await testedProvider();
        const { cookie } = await signedIn("owner");

        const res = await send(label, id, cookie, { reason: REASON });

        expect(res.statusCode).toBe(gated[label].status);
        const subjectId = gated[label].action === "create" ? res.json().id : id;
        const rows = await prisma.adminAuditLog.findMany({ where: { resource: "provider", action: gated[label].action } });
        const [row] = rows.filter((entry) => (entry.after as Json).providerId === subjectId);
        expect(row.reason).toBe(REASON);
        for (const key of [THIRD_KEY, MARKER_KEY]) {
          expect(res.body).not.toContain(key);
          expect(JSON.stringify(await prisma.adminAuditLog.findMany())).not.toContain(key);
          expect(output.filter((line) => line.includes(key))).toEqual([]);
        }
      },
    );

    it.each([
      ["no reason", {}],
      ["a whitespace-only reason", { reason: "   " }],
    ])("model create and update with %s: 400 naming reason, no model changes, no audit row", async (_case, extra) => {
      const { cookie, adminId } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const model = await createModel(prisma, { providerRecordId: provider.id });
      const modelsBefore = await prisma.aiModel.findMany({ orderBy: { id: "asc" } });

      const created = await call("POST", `/admin/providers/${provider.id}/models`, cookie, { ...modelBody(), ...extra });
      const updated = await call("PATCH", `/admin/providers/${provider.id}/models/${model.id}`, cookie, { active: false, ...extra });

      expect([created.statusCode, updated.statusCode]).toEqual([400, 400]);
      expect(Object.keys(created.json().error.details)).toEqual(["reason"]);
      expect(Object.keys(updated.json().error.details)).toEqual(["reason"]);
      expect(await prisma.aiModel.findMany({ orderBy: { id: "asc" } })).toEqual(modelsBefore);
      expect(await prisma.adminAuditLog.count()).toBe(0);
    });

    it("model create and update with a reason: each audit row carries its reason (no re-authentication needed)", async () => {
      const { cookie, adminId } = await signedIn("owner", null);
      const provider = await createProvider(prisma, { createdByAdminId: adminId });

      const created = await call("POST", `/admin/providers/${provider.id}/models`, cookie, { ...modelBody(), reason: "add the new model" });
      const updated = await call("PATCH", `/admin/providers/${provider.id}/models/${created.json().id}`, cookie, { active: false, reason: "retire it" });

      expect([created.statusCode, updated.statusCode]).toEqual([201, 200]);
      const rows = await prisma.adminAuditLog.findMany({ where: { resource: "ai_model" }, orderBy: { createdAt: "asc" } });
      expect(rows.map((row) => [row.action, row.reason])).toEqual([
        ["create", "add the new model"],
        ["update", "retire it"],
      ]);
    });

    it("AC2: a custom role with providers:write but not models:write gets 403 on both model writes (control: its provider PATCH goes through)", async () => {
      const { adminId } = await signedIn("owner");
      await prisma.adminRole.create({ data: { name: "provider_editor", permissions: ["providers:read", "providers:write", "models:read"] } });
      const { cookie } = await signedIn("provider_editor");
      const provider = await createProvider(prisma, { createdByAdminId: adminId });
      const model = await createModel(prisma, { providerRecordId: provider.id });

      const statuses = [
        (await write("POST", `/admin/providers/${provider.id}/models`, cookie, modelBody())).statusCode,
        (await write("PATCH", `/admin/providers/${provider.id}/models/${model.id}`, cookie, { active: false })).statusCode,
        (await write("PATCH", `/admin/providers/${provider.id}`, cookie, { name: "renamed-by-editor" })).statusCode,
      ];

      expect(statuses).toEqual([403, 403, 200]);
      expect(await prisma.aiModel.count()).toBe(1);
      expect((await prisma.aiModel.findUniqueOrThrow({ where: { id: model.id } })).active).toBe(true);
      expect(await prisma.adminAuditLog.count({ where: { resource: "ai_model" } })).toBe(0);
    });
  });

  // RNX-445 (S1, SSRF): the outbound URL guard on a provider's base URL, in production mode with the dev flag off.
  describe("RNX-445: the base URL guard (production mode)", () => {
    const savedNodeEnv = process.env.NODE_ENV;
    const REFUSED_URLS: [string, string][] = [
      ["the ECS task-role credentials endpoint", "http://169.254.170.2"],
      ["a private IP literal", "https://10.0.0.5/v1"],
      ["localhost", "https://localhost/v1"],
      ["an IPv6 literal", "https://[::1]/v1"],
      ["a public IP literal", "https://8.8.8.8/v1"],
      ["a host resolving to 192.168.1.1", "https://internal-router.example/v1"],
      ["a host resolving to fd00::1", "https://ula-router.example/v1"],
      ["a host resolving to ::ffff:10.0.0.1", "https://mapped-router.example/v1"],
      ["a host that does not resolve", "https://unknown-router.example/v1"],
      ["a query string", "https://openrouter.ai/api/v1?x=1"],
      ["a fragment", "https://openrouter.ai/api/v1#x"],
    ];

    beforeEach(() => {
      process.env.NODE_ENV = "production";
      delete process.env.ALLOW_PRIVATE_PROVIDER_URLS;
    });

    afterEach(() => {
      process.env.NODE_ENV = savedNodeEnv;
      process.env.ALLOW_PRIVATE_PROVIDER_URLS = "true";
    });

    const createBody = (baseUrl: string): Json => ({ type: "9router", name: "guarded", baseUrl, apiKey: MARKER_KEY });

    it.each(REFUSED_URLS)("AC1/AC3: create with %s is 400 naming baseUrl, and nothing is stored", async (_label, inputUrl) => {
      const { cookie } = await signedIn("owner");
      const res = await write("POST", "/admin/providers", cookie, createBody(inputUrl));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details).toHaveProperty("baseUrl");
      expect(await prisma.provider.count()).toBe(0);
      expect(await prisma.adminAuditLog.count()).toBe(0);
    });

    it.each(REFUSED_URLS)("AC1/AC3: update with %s is 400 naming baseUrl, and the provider is unchanged", async (_label, inputUrl) => {
      const { adminId, cookie } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId, baseUrl: "https://openrouter.ai/api/v1" });
      const res = await write("PATCH", `/admin/providers/${provider.id}`, cookie, { baseUrl: inputUrl, apiKey: SECOND_KEY });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details).toHaveProperty("baseUrl");
      const stored = await storedProvider(provider.id);
      expect(stored.baseUrl).toBe("https://openrouter.ai/api/v1");
      expect(stored.apiKeyCiphertext).toBe(provider.apiKeyCiphertext);
      expect(await prisma.adminAuditLog.count()).toBe(0);
    });

    it("AC1: http to a public host is refused in production", async () => {
      const { cookie } = await signedIn("owner");
      const res = await write("POST", "/admin/providers", cookie, createBody("http://openrouter.ai/api/v1"));
      expect(res.statusCode).toBe(400);
      expect(await prisma.provider.count()).toBe(0);
    });

    it("AC2: https://openrouter.ai/api/v1 (public address) is accepted on create and on update", async () => {
      const { cookie } = await signedIn("owner");
      const created = await write("POST", "/admin/providers", cookie, createBody("https://openrouter.ai/api/v1"));
      expect(created.statusCode).toBe(201);
      const updated = await write("PATCH", `/admin/providers/${created.json().id}`, cookie, { baseUrl: "https://openrouter.ai/api/v2", apiKey: SECOND_KEY });
      expect(updated.statusCode).toBe(200);
      expect((await storedProvider(created.json().id)).baseUrl).toBe("https://openrouter.ai/api/v2");
    });

    it("a PATCH without a baseUrl needs no DNS lookup (a rename of a provider with an unresolvable stored host works)", async () => {
      const { adminId, cookie } = await signedIn("owner");
      const provider = await createProvider(prisma, { createdByAdminId: adminId, baseUrl: "https://unknown-router.example/v1" });
      const res = await write("PATCH", `/admin/providers/${provider.id}`, cookie, { name: "renamed" });
      expect(res.statusCode).toBe(200);
    });
  });
});
