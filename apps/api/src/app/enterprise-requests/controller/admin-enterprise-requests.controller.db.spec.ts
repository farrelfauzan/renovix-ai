import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { AdminAuthModule } from "../../admin-auth/admin-auth.module";
import { PERSONAL_DATA_MASK } from "../../admin-auth/config/personal-data-mask";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import { PrismaService } from "../../prisma/prisma.service";
import { EnterpriseRequestsModule } from "../enterprise-requests.module";
import { EnterpriseRequestRepository } from "../repository/enterprise-request.repository";
import { AdminEnterpriseRequestsService } from "../service/admin-enterprise-requests.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { BACK_OFFICE_ORIGIN, createAdmin } from "../../../../test/admin-auth";
import { asSessionUser } from "../../../../test/as-session-user";
import { saveEnterpriseBankTransfer } from "../../../../test/save-enterprise-bank-transfer";
import { createUser } from "../../../../test/factories";
import { findLeakedValues } from "../../../../test/find-leaked-values";

// RNX-32 AC1, AC3, AC4 and the negative cases: the back-office Enterprise request routes, real HTTP (Fastify `inject`)
// on the test database. Operations holds enterprise_requests:read and :write; Finance only :read (D597); Support
// neither. The USD to IDR rate is stored fresh in each test, and the rate source is never called (fetch refuses).
// Made-up values only.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

/** The pg driver's client: every SQL statement Prisma sends goes through its `query` (counted for AC3). */
const { Client } = require("pg") as { Client: { prototype: { query: (...args: unknown[]) => unknown } } };

type Json = Record<string, any>;

const ACCESS = "rx_admin_access";
const DAY_MS = 24 * 60 * 60 * 1000;
/** The rate stored for every test, and the newer one AC4 adds after the approval. */
const TEST_RATE = "16543.210000";
const NEWER_RATE = "17000.000000";
/** USD 2,500.00 a month; at TEST_RATE: 250000 x 16543.21 / 100 = 41,358,025 rupiah, rounded up to Rp1.000. */
const MONTHLY_PRICE_USD_CENTS = 250_000;
const EXPECTED_AMOUNT_RUPIAH = 41_359_000;
/** RNX-465 (D624): a version's pool credits per period; approval refuses a version without them. */
const POOL_CREDITS = "5000";
const PROFILE = {
  companyName: "Acme Logistics",
  industry: "Logistics",
  sizeBand: "51-200",
  country: "ID",
  timezone: "Asia/Jakarta",
  toolsUsed: ["Slack"],
  expectedSeats: 40,
  useCases: "Support drafts.",
  contactName: "Dewi Example",
  phone: "+62 812 0000 0000",
};

describe("RNX-32: Enterprise requests for staff (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  const today = () => new Date(new Date().toISOString().slice(0, 10));

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ imports: [AdminAuthModule, EnterpriseRequestsModule] }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await prisma.exchangeRate.create({ data: { base: "USD", quote: "IDR", rate: TEST_RATE, rateDate: today(), fetchedAt: new Date(), source: "frankfurter" } });
    await saveEnterpriseBankTransfer(moduleRef);
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("RNX-32 test: no network"));
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app?.close());

  /** An admin of this role with a full session. */
  const signedIn = async (role: string) => {
    const admin = await createAdmin(prisma, moduleRef, { email: `${role}-${randomUUID().slice(0, 6)}@example.com`, role });
    const session = await moduleRef.get(AdminSessionService).start(admin.id, "full", "jest");
    return { adminId: admin.id, cookie: `${ACCESS}=${session.accessToken}` };
  };
  const call = (method: "GET" | "POST", url: string, headers: Record<string, string>, payload?: object) =>
    app.inject({ method, url, headers: { ...BACK_OFFICE_ORIGIN, ...headers }, payload });
  const approve = (cookie: string, id: string, bundleVersionId: string) =>
    call("POST", `/admin/enterprise-requests/${id}/approve`, { cookie }, { bundleVersionId });
  const reject = (cookie: string, id: string, reason = "Not a company") =>
    call("POST", `/admin/enterprise-requests/${id}/reject`, { cookie }, { reason });
  /** An Enterprise bundle version at this monthly USD price and these pool credits (null: not decided, D1). */
  const createVersion = async (monthlyPriceUsdCents: number | null = MONTHLY_PRICE_USD_CENTS, poolCreditsPerPeriod: string | null = POOL_CREDITS) => {
    const bundle = await prisma.enterpriseBundle.create({ data: { name: `bundle-${randomUUID().slice(0, 8)}`, active: true } });
    return prisma.enterpriseBundleVersion.create({ data: { bundleId: bundle.id, versionNumber: 1, monthlyPriceUsdCents, poolCreditsPerPeriod, createdBy: "test", reason: "RNX-32" } });
  };
  /** A user who signed up with this email and submitted a request (through the product route) with this work email. */
  const submitRequest = async (signUpEmail = `owner-${randomUUID().slice(0, 6)}@acme-logistics.test`, workEmail = "dewi@acme-logistics.test") => {
    const user = await createUser(prisma, { email: signUpEmail });
    const res = await app.inject({ method: "POST", url: "/enterprise-requests", headers: asSessionUser(user), payload: { ...PROFILE, workEmail } });
    expect(res.statusCode).toBe(201);
    return { user, id: res.json().id as string };
  };
  /** Everything a refused decision must leave as it was. */
  const snapshot = async () => ({
    requests: await prisma.enterpriseRequest.findMany({ orderBy: { id: "asc" } }),
    invoices: await prisma.enterpriseInvoice.findMany({ orderBy: { id: "asc" } }),
    audit: await prisma.adminAuditLog.count(),
  });

  describe("AC1: permissions, and approval activates nothing", () => {
    it.each([
      ["approve", "finance"],
      ["reject", "finance"],
      ["approve", "support"],
      ["reject", "support"],
    ])("%s by staff without enterprise_requests:write (%s): 403, nothing written", async (decision, role) => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn(role);
      const expected = await snapshot();

      const actual = decision === "approve" ? await approve(cookie, id, version.id) : await reject(cookie, id);

      expect(actual.statusCode).toBe(403);
      expect(await snapshot()).toEqual(expected);
    });

    it.each(["finance", "viewer"])("staff with enterprise_requests:read only (%s) may list and read (200)", async (role) => {
      const { id } = await submitRequest();
      const { cookie } = await signedIn(role);

      const listed = await call("GET", "/admin/enterprise-requests", { cookie });
      const read = await call("GET", `/admin/enterprise-requests/${id}`, { cookie });

      expect([listed.statusCode, read.statusCode]).toEqual([200, 200]);
    });

    it.each([
      ["finance", false],
      ["viewer", false],
      ["operations", true],
    ])("D56: the detail shows the contact's name, work email and phone to %s only with users:read_pii (shown: %s)", async (role, isShown) => {
      const { id } = await submitRequest();
      const { cookie } = await signedIn(role);

      const actual = (await call("GET", `/admin/enterprise-requests/${id}`, { cookie })).json().profile;

      const expected = isShown
        ? { contactName: PROFILE.contactName, workEmail: "dewi@acme-logistics.test", phone: PROFILE.phone }
        : { contactName: PERSONAL_DATA_MASK, workEmail: PERSONAL_DATA_MASK, phone: PERSONAL_DATA_MASK };
      expect(actual).toMatchObject({ ...expected, companyName: PROFILE.companyName });
    });

    it.each(["approve", "reject"])("D56: the %s response to a custom role with enterprise_requests:write but no users:read_pii is masked", async (decision) => {
      const { id } = await submitRequest();
      const version = await createVersion();
      await prisma.adminRole.create({ data: { name: "deal-desk", permissions: ["enterprise_requests:read", "enterprise_requests:write"] } });
      const { cookie } = await signedIn("deal-desk");

      const actual = decision === "approve" ? await approve(cookie, id, version.id) : await reject(cookie, id);

      expect(actual.statusCode).toBe(200);
      expect(actual.json().profile).toMatchObject({ contactName: PERSONAL_DATA_MASK, workEmail: PERSONAL_DATA_MASK, phone: PERSONAL_DATA_MASK });
    });

    it("staff without enterprise_requests:read (support): 403 on the list and the detail", async () => {
      const { id } = await submitRequest();
      const { cookie } = await signedIn("support");

      const listed = await call("GET", "/admin/enterprise-requests", { cookie });
      const read = await call("GET", `/admin/enterprise-requests/${id}`, { cookie });

      expect([listed.statusCode, read.statusCode]).toEqual([403, 403]);
    });

    it("a product user (session cookie) on every staff route: 401, nothing written (Q7)", async () => {
      const { user, id } = await submitRequest();
      const version = await createVersion();
      const headers = asSessionUser(user);
      const expected = await snapshot();

      const actual = await Promise.all([
        call("GET", "/admin/enterprise-requests", headers),
        call("GET", `/admin/enterprise-requests/${id}`, headers),
        call("POST", `/admin/enterprise-requests/${id}/approve`, headers, { bundleVersionId: version.id }),
        call("POST", `/admin/enterprise-requests/${id}/reject`, headers, { reason: "x" }),
      ]);

      expect(actual.map((res) => res.statusCode)).toEqual([401, 401, 401, 401]);
      expect(await snapshot()).toEqual(expected);
    });

    it("after approval, with the first invoice unpaid: no company, contract, credit account or pool, and no purchase snapshot", async () => {
      const { user, id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn("operations");

      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(200);
      expect(await prisma.company.count()).toBe(0);
      expect(await prisma.companyContract.count()).toBe(0);
      expect(await prisma.creditAccount.count()).toBe(0);
      expect(await prisma.purchaseSnapshot.count({ where: { buyerUserId: user.id } })).toBe(0);
      expect(await prisma.enterpriseInvoice.count()).toBe(1);
    });
  });

  describe("AC3: the list's review flags, in one query for the page", () => {
    it("free-mail, matching corporate domain (3 same-domain sign-ups) and non-matching corporate domain", async () => {
      await createUser(prisma, { email: "a@acme-logistics.test" });
      await createUser(prisma, { email: "b@ACME-LOGISTICS.test" });
      await createUser(prisma, { email: "someone@globex.test" });
      const matching = await submitRequest("owner@acme-logistics.test", "dewi@acme-logistics.test");
      const freeMail = await submitRequest("person@initech.test", "boss@gmail.com");
      const nonMatching = await submitRequest("me@personal.test", "cto@globex.test");
      const { cookie } = await signedIn("operations");

      const actual = await call("GET", "/admin/enterprise-requests", { cookie });

      expect(actual.statusCode).toBe(200);
      const body = actual.json();
      expect(body).toMatchObject({ page: 1, pageSize: 50, hasMore: false });
      const byId = Object.fromEntries(body.items.map((item: Json) => [item.id, item]));
      expect(byId[matching.id]).toMatchObject({ status: "submitted", companyName: "Acme Logistics", workEmailDomain: "acme-logistics.test", isFreeMail: false, domainMatchesSignUp: true, sameDomainSignUps: 3 });
      expect(byId[freeMail.id]).toMatchObject({ workEmailDomain: "gmail.com", isFreeMail: true, domainMatchesSignUp: false, sameDomainSignUps: 0 });
      expect(byId[nonMatching.id]).toMatchObject({ workEmailDomain: "globex.test", isFreeMail: false, domainMatchesSignUp: false, sameDomainSignUps: 1 });
      expect(body.items.map((item: Json) => item.id)).toEqual([nonMatching.id, freeMail.id, matching.id]);
      expect(JSON.stringify(body)).not.toContain("dewi@");
    });

    it("a page of five requests is read with exactly one SQL statement", async () => {
      for (let i = 0; i < 5; i += 1) await submitRequest(`owner${i}@corp${i}.test`, `contact${i}@corp${i}.test`);
      const service = moduleRef.get(AdminEnterpriseRequestsService);
      const query = jest.spyOn(Client.prototype, "query");

      const actual = await service.list({ page: 1 });

      const statements = query.mock.calls.length;
      query.mockRestore();
      expect(actual.items).toHaveLength(5);
      expect(actual.items.every((item) => item.sameDomainSignUps === 1 && item.domainMatchesSignUp)).toBe(true);
      expect(statements).toBe(1);
    });

    it("status filters; a page past the end is empty; an unknown query parameter is 400", async () => {
      const first = await submitRequest();
      await submitRequest();
      const { cookie } = await signedIn("operations");
      await reject(cookie, first.id);

      const rejected = await call("GET", "/admin/enterprise-requests?status=rejected", { cookie });
      const pastEnd = await call("GET", "/admin/enterprise-requests?page=2", { cookie });
      const unknown = await call("GET", "/admin/enterprise-requests?email=x", { cookie });

      expect(rejected.json().items.map((item: Json) => item.id)).toEqual([first.id]);
      expect(pastEnd.json()).toEqual({ page: 2, pageSize: 50, hasMore: false, items: [] });
      expect(unknown.statusCode).toBe(400);
    });
  });

  describe("AC4: the proposal and the first invoice", () => {
    it("names the version, leaves D2/D18/D27 not set, and freezes USD x rate with the due date 7 days after approval", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie, adminId } = await signedIn("operations");

      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(200);
      const body = actual.json();
      expect(body).toMatchObject({ id, status: "approved", decidedByAdminId: adminId, rejectReason: null });
      expect(body.proposal).toEqual({
        bundleVersionId: version.id,
        bundleName: expect.any(String),
        versionNumber: 1,
        monthlyPriceUsdCents: MONTHLY_PRICE_USD_CENTS,
        capPolicy: null,
        topUpRoles: null,
        graceDays: null,
      });
      expect(body.invoice).toMatchObject({
        amountUsdCents: MONTHLY_PRICE_USD_CENTS,
        exchangeRate: "16543.21",
        exchangeRateDate: today().toISOString().slice(0, 10),
        exchangeRateSource: "frankfurter",
        amountRupiah: EXPECTED_AMOUNT_RUPIAH,
      });
      const stored = await prisma.enterpriseRequest.findUniqueOrThrow({ where: { id }, include: { invoice: true } });
      expect(stored).toMatchObject({ proposedBundleVersionId: version.id, capPolicy: null, topUpRoles: null, graceDays: null });
      expect(stored.invoice!.dueAt.getTime() - stored.decidedAt!.getTime()).toBe(7 * DAY_MS);
      expect(new Date(body.invoice.dueAt).getTime()).toBe(stored.invoice!.dueAt.getTime());
    });

    it("a newer exchange rate after approval changes neither the invoice's rate nor its amount", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn("operations");
      await approve(cookie, id, version.id);
      const before = await prisma.enterpriseInvoice.findFirstOrThrow();
      await prisma.exchangeRate.create({ data: { base: "USD", quote: "IDR", rate: NEWER_RATE, rateDate: new Date(today().getTime() + DAY_MS), fetchedAt: new Date(), source: "frankfurter" } });

      const actual = await call("GET", `/admin/enterprise-requests/${id}`, { cookie });

      expect(actual.json().invoice).toMatchObject({ exchangeRate: "16543.21", amountRupiah: EXPECTED_AMOUNT_RUPIAH });
      expect(await prisma.enterpriseInvoice.findFirstOrThrow()).toEqual(before);
    });

    it("approve writes one audit row with ids only; reject stores the reason and audits it", async () => {
      const approved = await submitRequest();
      const rejected = await submitRequest();
      const version = await createVersion();
      const { cookie, adminId } = await signedIn("operations");

      await approve(cookie, approved.id, version.id);
      const actualReject = await reject(cookie, rejected.id, "  Not an Enterprise fit  ");

      const rows = await prisma.adminAuditLog.findMany({ where: { resource: "enterprise_request" }, orderBy: { createdAt: "asc" } });
      expect(rows.map((row) => [row.action, row.adminId, row.reason])).toEqual([["approve", adminId, ""], ["reject", adminId, "Not an Enterprise fit"]]);
      const invoice = await prisma.enterpriseInvoice.findFirstOrThrow();
      expect(rows[0].after).toEqual({ requestId: approved.id, status: "approved", bundleVersionId: version.id, invoiceId: invoice.id });
      expect(findLeakedValues(JSON.stringify(rows.map((row) => [row.before, row.after])), ["Acme", "Dewi", PROFILE.phone])).toEqual([]);
      expect(actualReject.statusCode).toBe(200);
      expect(actualReject.json()).toMatchObject({ status: "rejected", rejectReason: "Not an Enterprise fit", proposal: null, invoice: null });
    });
  });

  describe("D610 and the negative cases", () => {
    it.each([
      ["approve an approved request", "approve", "approve"],
      ["reject an approved request", "approve", "reject"],
      ["approve a rejected request", "reject", "approve"],
      ["reject a rejected request", "reject", "reject"],
    ])("%s: 409, nothing written", async (_case, first, second) => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn("operations");
      await (first === "approve" ? approve(cookie, id, version.id) : reject(cookie, id));
      const expected = await snapshot();

      const actual = second === "approve" ? await approve(cookie, id, version.id) : await reject(cookie, id);

      expect(actual.statusCode).toBe(409);
      expect(await snapshot()).toEqual(expected);
    });

    it("an unknown request id: 404 on the detail, approve and reject, nothing written", async () => {
      const version = await createVersion();
      const { cookie } = await signedIn("operations");
      const unknownId = randomUUID();
      const expected = await snapshot();

      const actual = [
        await call("GET", `/admin/enterprise-requests/${unknownId}`, { cookie }),
        await approve(cookie, unknownId, version.id),
        await reject(cookie, unknownId),
      ];

      expect(actual.map((res) => res.statusCode)).toEqual([404, 404, 404]);
      expect(await snapshot()).toEqual(expected);
    });

    it.each([
      ["a bundle version without a price (D1 open)", "unpriced"],
      ["a bundle version priced at 0 USD (no invoice of Rp 0)", "zero"],
      ["an unknown bundle version", "unknown"],
      ["RNX-465 AC8 (D624): a priced bundle version without pool credits", "no-pool"],
      ["RNX-465 AC8 (D624): a priced bundle version with 0 pool credits", "zero-pool"],
    ])("%s: 400, nothing written", async (_case, kind) => {
      const { id } = await submitRequest();
      const prices: Record<string, [number | null, string | null]> = { unpriced: [null, POOL_CREDITS], zero: [0, POOL_CREDITS], unknown: [null, POOL_CREDITS], "no-pool": [MONTHLY_PRICE_USD_CENTS, null], "zero-pool": [MONTHLY_PRICE_USD_CENTS, "0"] };
      const unpriced = await createVersion(...prices[kind]);
      const { cookie } = await signedIn("operations");
      const expected = await snapshot();

      const actual = await approve(cookie, id, kind === "unknown" ? randomUUID() : unpriced.id);

      expect(actual.statusCode).toBe(400);
      expect(await snapshot()).toEqual(expected);
    });

    it("no usable exchange rate: 503 passes through, nothing written", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn("operations");
      await prisma.exchangeRate.deleteMany();
      const expected = await snapshot();

      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(503);
      expect(await snapshot()).toEqual(expected);
    });

    it("two approvals at the same time, both past the status read: one 200, one 409, exactly one invoice and one approve audit row", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const { cookie } = await signedIn("operations");
      // Both approvals read the request as `submitted` before either goes on, so the conditional UPDATE decides the race.
      const repository = moduleRef.get(EnterpriseRequestRepository);
      const findById = repository.findById.bind(repository);
      let reads = 0;
      let releaseReads: () => void = () => undefined;
      const bothRead = new Promise<void>((resolve) => (releaseReads = resolve));
      jest.spyOn(repository, "findById").mockImplementation(async (...args) => {
        const row = await findById(...args);
        reads += 1;
        if (reads === 2) releaseReads();
        await bothRead;
        return row;
      });

      const actual = await Promise.all([approve(cookie, id, version.id), approve(cookie, id, version.id)]);

      expect(actual.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      expect(await prisma.enterpriseInvoice.count()).toBe(1);
      expect(await prisma.adminAuditLog.count({ where: { resource: "enterprise_request", action: "approve" } })).toBe(1);
    });

    it.each([
      ["approve", { bundleVersionId: "not-a-uuid" }, ["bundleVersionId"]],
      ["approve", { bundleVersionId: randomUUID(), graceDays: 7 }, []],
      ["reject", { reason: "   " }, ["reason"]],
      ["reject", { reason: "x".repeat(1001) }, ["reason"]],
    ])("%s with an invalid body: the shared 400 shape, nothing written", async (decision, inputBody, expectedFields) => {
      const { id } = await submitRequest();
      const { cookie } = await signedIn("operations");
      const expected = await snapshot();

      const actual = await call("POST", `/admin/enterprise-requests/${id}/${decision}`, { cookie }, inputBody);

      expect(actual.statusCode).toBe(400);
      expect(actual.json()).toEqual({ error: { message: "Invalid request body", type: "invalid_request_error", details: expect.any(Object) } });
      expect(Object.keys(actual.json().error.details).sort()).toEqual(expectedFields);
      expect(await snapshot()).toEqual(expected);
    });
  });
});
