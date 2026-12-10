import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { AdminAuthModule } from "../../admin-auth/admin-auth.module";
import { PERSONAL_DATA_MASK } from "../../admin-auth/config/personal-data-mask";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import { CreditLedgerService } from "../../billing/service/credit-ledger.service";
import { OfferSeedDto } from "../../offers/dto/offer-seed.dto";
import { CompanyContractRepository } from "../../offers/repository/company-contract.repository";
import { EntitlementService } from "../../offers/service/entitlement.service";
import { OfferSeedService } from "../../offers/service/offer-seed.service";
import { PrismaService } from "../../prisma/prisma.service";
import { EnterpriseRequestsModule } from "../enterprise-requests.module";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { BACK_OFFICE_ORIGIN, createAdmin } from "../../../../test/admin-auth";
import { asSessionUser } from "../../../../test/as-session-user";
import { createCompanyPool } from "../../../../test/company-pool";
import { saveEnterpriseBankTransfer } from "../../../../test/save-enterprise-bank-transfer";
import { createUser } from "../../../../test/factories";
import { findLeakedValues } from "../../../../test/find-leaked-values";

// RNX-465: "Mark as paid" on the back office's Enterprise request routes, real HTTP (Fastify `inject`) on the test
// database. Every test applies the shipped offer seed first (prisma/offers.seed.json: the D615 Enterprise package
// version, seatCeiling 100). Finance holds credits:adjust (D597); Operations holds enterprise_requests:write but not
// credits:adjust. The USD to IDR rate is stored fresh in each test; the rate source is never called (fetch refuses).
// Made-up values only.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

type Json = Record<string, any>;

const ACCESS = "rx_admin_access";
const SHIPPED_SEED_FILE = resolve(__dirname, "../../../../../../prisma/offers.seed.json");
const TEST_RATE = "16543.210000";
/** USD 2,500.00 a month; at TEST_RATE the invoice is 41,359,000 rupiah (see the RNX-32 spec). */
const MONTHLY_PRICE_USD_CENTS = 250_000;
const EXPECTED_AMOUNT_RUPIAH = 41_359_000;
const POOL_CREDITS = "5000";
/** The shipped seed's seatCeiling (D7). */
const SEAT_CEILING = 100;
const ALL_TIERS = ["standard", "advanced", "premium", "frontier"];
const MINUTE_MS = 60_000;
const ALREADY_PAID = "Enterprise invoice is already paid";
const HAS_CONTRACT = "The requester's company already has a contract";
const SECOND_ADMIN_ELSEWHERE = "The requester is already the second admin of another company";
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
const PAYMENT = { proofReference: "  TRF-2026-0001  ", reason: "Paid by bank transfer", seatLimit: 25 };

describe("RNX-465: Mark as paid activates the Enterprise company once (Fastify, test database)", () => {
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
    await moduleRef.get(OfferSeedService, { strict: false }).applySeed(OfferSeedDto.parse(JSON.parse(readFileSync(SHIPPED_SEED_FILE, "utf8"))), "test");
    await saveEnterpriseBankTransfer(moduleRef);
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("RNX-465 test: no network"));
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app?.close());

  /** An admin of this role with a full session, re-authenticated `reauthAgo` ms ago (null: never). */
  const signedIn = async (role: string, reauthAgo: number | null = 0) => {
    const admin = await createAdmin(prisma, moduleRef, { email: `${role}-${randomUUID().slice(0, 6)}@example.com`, role });
    const session = await moduleRef.get(AdminSessionService).start(admin.id, "full", "jest");
    if (reauthAgo !== null) await prisma.adminSession.update({ where: { id: session.sessionId }, data: { lastReauthAt: new Date(Date.now() - reauthAgo) } });
    return { adminId: admin.id, cookie: `${ACCESS}=${session.accessToken}` };
  };
  const markPaid = (headers: Record<string, string>, id: string, payload: object = PAYMENT) =>
    app.inject({ method: "POST", url: `/admin/enterprise-requests/${id}/mark-paid`, headers: { ...BACK_OFFICE_ORIGIN, ...headers }, payload });
  /** An Enterprise bundle version at the test price with these pool credits. */
  const createVersion = async (poolCreditsPerPeriod: string | null = POOL_CREDITS) => {
    const bundle = await prisma.enterpriseBundle.create({ data: { name: `bundle-${randomUUID().slice(0, 8)}`, active: true } });
    return prisma.enterpriseBundleVersion.create({ data: { bundleId: bundle.id, versionNumber: 1, monthlyPriceUsdCents: MONTHLY_PRICE_USD_CENTS, poolCreditsPerPeriod, createdBy: "test", reason: "RNX-465" } });
  };
  /** A user's request, submitted through the product route. */
  const submitRequest = async () => {
    const user = await createUser(prisma, { email: `owner-${randomUUID().slice(0, 6)}@acme-logistics.test` });
    const res = await app.inject({ method: "POST", url: "/enterprise-requests", headers: asSessionUser(user), payload: { ...PROFILE, workEmail: "dewi@acme-logistics.test" } });
    expect(res.statusCode).toBe(201);
    return { user, id: res.json().id as string };
  };
  /** A request approved through the RNX-32 route (Operations), with its unpaid first invoice. */
  const approvedRequest = async () => {
    const { user, id } = await submitRequest();
    const version = await createVersion();
    const { cookie } = await signedIn("operations");
    const approved = await app.inject({ method: "POST", url: `/admin/enterprise-requests/${id}/approve`, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload: { bundleVersionId: version.id } });
    expect(approved.statusCode).toBe(200);
    const invoice = await prisma.enterpriseInvoice.findUniqueOrThrow({ where: { requestId: id } });
    return { user, id, version, invoice };
  };
  /** Everything an activation writes; a refused call must leave it as it was. */
  const state = async () => ({
    invoices: await prisma.enterpriseInvoice.findMany({ orderBy: { id: "asc" } }),
    companies: await prisma.company.findMany({ orderBy: { id: "asc" } }),
    contracts: await prisma.companyContract.count(),
    accounts: await prisma.creditAccount.findMany({ orderBy: { id: "asc" } }),
    entries: await prisma.creditLedgerEntry.count(),
    snapshots: await prisma.purchaseSnapshot.count(),
    changes: await prisma.catalogChange.count(),
    markPaidAudit: await prisma.adminAuditLog.count({ where: { action: "mark_paid" } }),
  });
  const enterpriseVersion = () => prisma.packageVersion.findFirstOrThrow({ where: { package: { name: "Enterprise" } }, orderBy: { versionNumber: "desc" } });

  describe("AC1: activation", () => {
    it("company created, contract with the entered seat limit, all tiers, WhatsApp per the package's channels, member share null; pool granted; one audit row", async () => {
      const { user, id, version, invoice } = await approvedRequest();
      const { cookie, adminId } = await signedIn("finance");
      const enterprise = await enterpriseVersion();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(200);
      expect(actual.json().invoice).toMatchObject({ id: invoice.id, paidAt: expect.any(String), paidByAdminId: adminId, proofReference: "TRF-2026-0001" });
      const company = await prisma.company.findUniqueOrThrow({ where: { ownerUserId: user.id } });
      const contract = await prisma.companyContract.findFirstOrThrow({ where: { companyId: company.id } });
      expect(contract).toMatchObject({ bundleVersionId: version.id, seatLimit: 25, allowedTiers: ALL_TIERS, whatsappEnabled: true, defaultMemberShareCredits: null, graceDays: null, capPolicy: null, topUpRoles: null });
      expect(contract.seatLimit).not.toBe(PROFILE.expectedSeats);
      expect(enterprise.allowedChannels).toContain("whatsapp");
      const pool = await prisma.creditAccount.findFirstOrThrow({ where: { companyId: company.id, wallet: "paid" }, include: { entries: true } });
      expect(pool.balance.toFixed()).toBe(POOL_CREDITS);
      expect(pool.entries.map((e) => [e.type, e.amount.toFixed(), e.memberUserId, e.reference, e.idempotencyKey])).toEqual([
        ["plan_grant", POOL_CREDITS, user.id, `enterprise_invoice:${invoice.id}`, `enterprise_invoice:${invoice.id}`],
      ]);
      const audit = await prisma.adminAuditLog.findMany({ where: { action: "mark_paid" } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ adminId, resource: "enterprise_request", reason: PAYMENT.reason, createdAt: expect.any(Date), effectiveAt: expect.any(Date) });
      expect(audit[0].after).toMatchObject({ requestId: id, invoiceId: invoice.id, proofReference: "TRF-2026-0001", seatLimit: 25, companyId: company.id, contractId: contract.id, paidAt: expect.any(String) });
      expect(findLeakedValues(JSON.stringify([audit[0].before, audit[0].after]), ["Acme", "Dewi", PROFILE.phone, user.email])).toEqual([]);
    });

    it("the owner's snapshot is the Enterprise package version priced from the invoice, with no credits of its own and the invoice's payment id", async () => {
      const { user, id, invoice } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      const enterprise = await enterpriseVersion();

      await markPaid({ cookie }, id);

      const actual = await prisma.purchaseSnapshot.findMany({ where: { buyerUserId: user.id } });
      expect(actual).toHaveLength(1);
      expect(actual[0]).toMatchObject({ packageVersionId: enterprise.id, paymentId: `enterprise_invoice:${invoice.id}`, priceUsdCents: MONTHLY_PRICE_USD_CENTS, priceRupiah: EXPECTED_AMOUNT_RUPIAH, exchangeRateSource: "frankfurter", collaborationEnabled: true });
      expect(actual[0].exchangeRate.toFixed()).toBe(invoice.exchangeRate.toFixed());
      expect(actual[0].creditsGranted.toNumber()).toBe(0);
    });

    it("D56: the response to Finance (no users:read_pii) masks the contact, as approve does", async () => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");

      const actual = await markPaid({ cookie }, id);

      expect(actual.json().profile).toMatchObject({ contactName: PERSONAL_DATA_MASK, workEmail: PERSONAL_DATA_MASK, phone: PERSONAL_DATA_MASK, companyName: PROFILE.companyName });
    });

    it("D610: the requester already owns a company without a contract: it is linked, not a second one", async () => {
      const { user, id } = await approvedRequest();
      const existing = await createCompanyPool(prisma, user.id, 0);
      const { cookie } = await signedIn("finance");

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(200);
      expect(await prisma.company.findMany()).toEqual([existing]);
      expect(await prisma.companyContract.count({ where: { companyId: existing.id } })).toBe(1);
    });

    it("D610: an Enterprise package version without the WhatsApp channel gives a contract with WhatsApp off", async () => {
      const { id } = await approvedRequest();
      const seeded = await enterpriseVersion();
      const { id: _id, versionNumber: _n, createdAt: _c, effectiveFrom: _e, ...terms } = seeded;
      await prisma.packageVersion.create({ data: { ...terms, versionNumber: 2, allowedChannels: ["web", "api"] } });
      const { cookie } = await signedIn("finance");

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(200);
      expect(await prisma.companyContract.findFirstOrThrow()).toMatchObject({ whatsappEnabled: false });
    });

    it("D610: a seat limit equal to the seatCeiling is accepted", async () => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");

      const actual = await markPaid({ cookie }, id, { ...PAYMENT, seatLimit: SEAT_CEILING });

      expect(actual.statusCode).toBe(200);
      expect(await prisma.companyContract.findFirstOrThrow()).toMatchObject({ seatLimit: SEAT_CEILING });
    });
  });

  describe("AC2: permissions", () => {
    it.each([
      ["Operations (enterprise_requests:write, no credits:adjust)", "operations", 0],
      ["a custom role with only enterprise_requests:read and :write", "deal-desk", 0],
      ["Finance (credits:adjust) without a re-authentication", "finance", null],
      ["Finance (credits:adjust) re-authenticated too long ago", "finance", 60 * MINUTE_MS],
    ])("%s: 403, nothing activated or audited", async (_case, role, reauthAgo) => {
      const { id } = await approvedRequest();
      await prisma.adminRole.create({ data: { name: "deal-desk", permissions: ["enterprise_requests:read", "enterprise_requests:write"] } });
      const { cookie } = await signedIn(role, reauthAgo);
      const expected = await state();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(403);
      expect(await state()).toEqual(expected);
    });

    it.each(["the requester (a member)", "a company owner"])("a product user, %s (session cookie): 401, nothing activated or audited", async (who) => {
      const { user, id } = await approvedRequest();
      const owner = await createUser(prisma, { email: `boss-${randomUUID().slice(0, 6)}@example.com` });
      await createCompanyPool(prisma, owner.id, 0);
      const expected = await state();

      const actual = await markPaid(asSessionUser(who === "a company owner" ? owner : user), id);

      expect(actual.statusCode).toBe(401);
      expect(await state()).toEqual(expected);
    });
  });

  describe("AC3: the invoice is paid once", () => {
    it("already paid: the second call is 409 and writes nothing", async () => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      await markPaid({ cookie }, id);
      const expected = await state();

      const actual = await markPaid({ cookie }, id, { ...PAYMENT, proofReference: "TRF-OTHER" });

      expect(actual.statusCode).toBe(409);
      expect(actual.json().message).toBe(ALREADY_PAID);
      expect(await state()).toEqual(expected);
    });

    it("two calls at the same time: one 200, one 409 (already paid); exactly one contract, one pool grant and one paid audit row", async () => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");

      const actual = await Promise.all([markPaid({ cookie }, id), markPaid({ cookie }, id, { ...PAYMENT, proofReference: "TRF-OTHER" })]);

      expect(actual.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      expect(actual.find((res) => res.statusCode === 409)!.json().message).toBe(ALREADY_PAID);
      expect(await prisma.companyContract.count()).toBe(1);
      expect(await prisma.creditLedgerEntry.count({ where: { type: "plan_grant" } })).toBe(1);
      expect(await prisma.adminAuditLog.count({ where: { action: "mark_paid" } })).toBe(1);
      expect(await prisma.purchaseSnapshot.count()).toBe(1);
    });
  });

  describe("AC3 and AC9: one owner's two invoices marked paid at the same time (review 6278695968)", () => {
    /** Two requests of one owner, each approved with its own unpaid first invoice; `hasCompany` gives the owner a company without a contract first. */
    const twoApproved = async (hasCompany: boolean) => {
      const { user, id: firstId } = await submitRequest();
      if (hasCompany) await createCompanyPool(prisma, user.id, 0);
      const second = await app.inject({ method: "POST", url: "/enterprise-requests", headers: asSessionUser(user), payload: { ...PROFILE, workEmail: "dewi@acme-logistics.test" } });
      expect(second.statusCode).toBe(201);
      const { cookie } = await signedIn("operations");
      for (const id of [firstId, second.json().id as string]) {
        const approved = await app.inject({ method: "POST", url: `/admin/enterprise-requests/${id}/approve`, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload: { bundleVersionId: (await createVersion()).id } });
        expect(approved.statusCode).toBe(200);
      }
      return [firstId, second.json().id as string];
    };

    it.each([["already owns a company", true], ["owns no company yet", false]])("the owner %s: one 200, one 409 (has a contract); one contract, one pool grant, one paid invoice", async (_case, hasCompany) => {
      const [firstId, secondId] = await twoApproved(hasCompany);
      const { cookie } = await signedIn("finance");

      const actual = await Promise.all([markPaid({ cookie }, firstId), markPaid({ cookie }, secondId, { ...PAYMENT, proofReference: "TRF-OTHER" })]);

      expect(actual.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      expect(actual.find((res) => res.statusCode === 409)!.json().message).toBe(HAS_CONTRACT);
      expect(await prisma.company.count()).toBe(1);
      expect(await prisma.companyContract.count()).toBe(1);
      expect(await prisma.creditLedgerEntry.count({ where: { type: "plan_grant" } })).toBe(1);
      expect(await prisma.enterpriseInvoice.count({ where: { paidAt: { not: null } } })).toBe(1);
      expect(await prisma.adminAuditLog.count({ where: { action: "mark_paid" } })).toBe(1);
    });
  });

  describe("AC4: one transaction", () => {
    it("the pool grant fails: 500, nothing remains and the invoice is still unpaid", async () => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      const expected = await state();
      jest.spyOn(CreditLedgerService.prototype, "appendEntry").mockRejectedValueOnce(new Error("RNX-465 planted: the pool grant fails"));

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(500);
      expect(await state()).toEqual(expected);
      expect((await prisma.enterpriseInvoice.findFirstOrThrow()).paidAt).toBeNull();
    });
  });

  describe("AC5: entitlements after activation", () => {
    it("the owner holds the Enterprise package version (all tiers, collaboration on), the seat limit is the contract's, and public pricing lists no Enterprise package", async () => {
      const { user, id } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      const enterprise = await enterpriseVersion();

      await markPaid({ cookie }, id);

      const actual = await moduleRef.get(EntitlementService, { strict: false }).getForUser(user.id);
      expect(actual).toMatchObject({ packageVersionId: enterprise.id, packageName: "Enterprise", collaborationEnabled: true });
      expect([...actual!.allowedTiers].sort()).toEqual([...ALL_TIERS].sort());
      const company = await prisma.company.findUniqueOrThrow({ where: { ownerUserId: user.id } });
      expect(await moduleRef.get(CompanyContractRepository).findCurrentSeatLimit(company.id)).toBe(25);
      const prices = await app.inject({ method: "GET", url: "/prices" });
      expect(prices.statusCode).toBe(200);
      expect(prices.json().packages).toEqual([]);
    });
  });

  describe("AC7: the seat limit", () => {
    it.each([
      ["no seatLimit", { proofReference: "TRF-1", reason: "Paid" }, 400],
      ["a seatLimit above the seatCeiling", { ...PAYMENT, seatLimit: SEAT_CEILING + 1 }, 400],
    ])("%s: 400, nothing activated, granted or audited", async (_case, inputBody, expectedStatus) => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id, inputBody);

      expect(actual.statusCode).toBe(expectedStatus);
      expect(await state()).toEqual(expected);
    });

    it("no seatCeiling setting: 400, nothing activated, granted or audited", async () => {
      const { id } = await approvedRequest();
      await prisma.platformSetting.deleteMany({ where: { name: "seatCeiling" } });
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(400);
      expect(actual.json().message).toContain("seatCeiling setting is not set");
      expect(await state()).toEqual(expected);
    });
  });

  describe("AC8: an invoice of a bundle version without pool credits", () => {
    it.each([
      ["not set", null],
      ["0", "0"],
    ])("pool credits %s, invoice seeded directly: 400, nothing activated", async (_case, poolCredits) => {
      const { id } = await submitRequest();
      const version = await createVersion(poolCredits);
      await prisma.enterpriseRequest.update({ where: { id }, data: { status: "approved", proposedBundleVersionId: version.id, decidedAt: new Date() } });
      await prisma.enterpriseInvoice.create({
        data: { requestId: id, bundleVersionId: version.id, amountUsdCents: MONTHLY_PRICE_USD_CENTS, exchangeRate: TEST_RATE, exchangeRateDate: today(), exchangeRateSource: "frankfurter", amountRupiah: EXPECTED_AMOUNT_RUPIAH, dueAt: new Date() },
      });
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(400);
      expect(await state()).toEqual(expected);
    });
  });

  describe("AC9 and the other refusals", () => {
    it("the requester's company already has a contract: 409, nothing written", async () => {
      const { user, id, version } = await approvedRequest();
      const company = await createCompanyPool(prisma, user.id, 0);
      await prisma.companyContract.create({ data: { companyId: company.id, bundleVersionId: version.id, seatLimit: 10, allowedTiers: ALL_TIERS, whatsappEnabled: false } });
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(409);
      expect(actual.json().message).toBe(HAS_CONTRACT);
      expect(await state()).toEqual(expected);
    });

    it("AC10 (D625): the requester is the second admin of another company: 409, nothing written, the invoice unpaid", async () => {
      const { user, id } = await approvedRequest();
      const otherOwner = await createUser(prisma);
      await prisma.company.create({ data: { ownerUserId: otherOwner.id, secondAdminUserId: user.id } });
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id);

      expect(actual.statusCode).toBe(409);
      expect(actual.json().message).toBe(SECOND_ADMIN_ELSEWHERE);
      expect(await state()).toEqual(expected);
    });

    it("an unknown request: 404; a request without an invoice (still submitted): 409; nothing written", async () => {
      const { id: submittedId } = await submitRequest();
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = [await markPaid({ cookie }, randomUUID()), await markPaid({ cookie }, submittedId)];

      expect(actual.map((res) => res.statusCode)).toEqual([404, 409]);
      expect(await state()).toEqual(expected);
    });

    it.each([
      [{ ...PAYMENT, proofReference: "   " }, ["proofReference"]],
      [{ ...PAYMENT, proofReference: "x".repeat(201) }, ["proofReference"]],
      [{ ...PAYMENT, reason: " " }, ["reason"]],
      [{ ...PAYMENT, seatLimit: 0 }, ["seatLimit"]],
      [{ ...PAYMENT, seatLimit: 2.5 }, ["seatLimit"]],
      [{ ...PAYMENT, expectedSeats: 40 }, []],
    ])("an invalid body %j: the shared 400 shape, nothing written", async (inputBody, expectedFields) => {
      const { id } = await approvedRequest();
      const { cookie } = await signedIn("finance");
      const expected = await state();

      const actual = await markPaid({ cookie }, id, inputBody);

      expect(actual.statusCode).toBe(400);
      expect(actual.json()).toEqual({ error: { message: "Invalid request body", type: "invalid_request_error", details: expect.any(Object) } });
      expect(Object.keys((actual.json() as Json).error.details).sort()).toEqual(expectedFields);
      expect(await state()).toEqual(expected);
    });
  });
});
