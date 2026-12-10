import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { AdminAuthModule } from "../../admin-auth/admin-auth.module";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import { PrismaService } from "../../prisma/prisma.service";
import { EnterpriseRequestsModule } from "../enterprise-requests.module";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { BACK_OFFICE_ORIGIN, createAdmin } from "../../../../test/admin-auth";
import { asSessionUser } from "../../../../test/as-session-user";
import { BANK_TRANSFER_DETAILS } from "../../../../test/enterprise-bank-transfer-details";
import { createUser } from "../../../../test/factories";
import { saveEnterpriseBankTransfer } from "../../../../test/save-enterprise-bank-transfer";

// RNX-471 AC3, AC4, AC5 and D610: the bank-transfer details on the first invoice, real HTTP (Fastify `inject`) on the test
// database. Made-up values only.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

type Json = Record<string, any>;

const ACCESS = "rx_admin_access";
const TEST_RATE = "16543.210000";
const NO_BANK_DETAILS = "Set the bank-transfer details in Settings before approving";
const CHANGED_DETAILS = { ...BANK_TRANSFER_DETAILS, bankName: "Other Bank", accountNumber: "9999-8888" };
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
  workEmail: "dewi@acme-logistics.test",
};

describe("RNX-471: the invoice's bank-transfer details (Fastify, test database)", () => {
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
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("RNX-471 test: no network"));
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app?.close());

  const signedInOperations = async () => {
    const admin = await createAdmin(prisma, moduleRef, { email: `operations-${randomUUID().slice(0, 6)}@example.com`, role: "operations" });
    const session = await moduleRef.get(AdminSessionService).start(admin.id, "full", "jest");
    return `${ACCESS}=${session.accessToken}`;
  };
  const approve = (cookie: string, id: string, bundleVersionId: string) =>
    app.inject({ method: "POST", url: `/admin/enterprise-requests/${id}/approve`, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload: { bundleVersionId } });
  const createVersion = async () => {
    const bundle = await prisma.enterpriseBundle.create({ data: { name: `bundle-${randomUUID().slice(0, 8)}`, active: true } });
    return prisma.enterpriseBundleVersion.create({ data: { bundleId: bundle.id, versionNumber: 1, monthlyPriceUsdCents: 250_000, poolCreditsPerPeriod: "5000", createdBy: "test", reason: "RNX-471" } });
  };
  const submitRequest = async () => {
    const user = await createUser(prisma, { email: `owner-${randomUUID().slice(0, 6)}@acme-logistics.test` });
    const res = await app.inject({ method: "POST", url: "/enterprise-requests", headers: asSessionUser(user), payload: PROFILE });
    expect(res.statusCode).toBe(201);
    return { user, id: res.json().id as string };
  };
  const readOwn = (user: { id: string; email: string }, id: string) => app.inject({ method: "GET", url: `/enterprise-requests/${id}`, headers: asSessionUser(user) });

  describe("AC3: the invoice keeps a copy of the details it was approved with", () => {
    it("approve stores the details on the invoice and returns them; a later change of the setting changes neither", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const cookie = await signedInOperations();

      const approved = await approve(cookie, id, version.id);
      await saveEnterpriseBankTransfer(moduleRef, CHANGED_DETAILS);
      const read = await app.inject({ method: "GET", url: `/admin/enterprise-requests/${id}`, headers: { ...BACK_OFFICE_ORIGIN, cookie } });

      expect(approved.statusCode).toBe(200);
      expect(approved.json().invoice.bankTransfer).toEqual(BANK_TRANSFER_DETAILS);
      expect(read.json().invoice.bankTransfer).toEqual(BANK_TRANSFER_DETAILS);
      expect((await prisma.enterpriseInvoice.findFirstOrThrow()).bankTransfer).toEqual(BANK_TRANSFER_DETAILS);
    });

    it("control: an invoice approved after the change holds the new details", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      await saveEnterpriseBankTransfer(moduleRef, CHANGED_DETAILS);

      const actual = await approve(await signedInOperations(), id, version.id);

      expect(actual.json().invoice.bankTransfer).toEqual(CHANGED_DETAILS);
    });
  });

  describe("AC4: without the setting, approval is refused", () => {
    it("409 with the message, no proposal and no invoice written, the request still submitted", async () => {
      await prisma.platformSetting.deleteMany();
      const { id } = await submitRequest();
      const version = await createVersion();
      const cookie = await signedInOperations();

      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(409);
      expect(actual.json().message).toBe(NO_BANK_DETAILS);
      expect(await prisma.enterpriseInvoice.count()).toBe(0);
      expect(await prisma.enterpriseRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "submitted", proposedBundleVersionId: null, decidedByAdminId: null });
      expect(await prisma.adminAuditLog.count({ where: { resource: "enterprise_request" } })).toBe(0);
    });

    it("control: the same request is approved once the setting is set", async () => {
      await prisma.platformSetting.deleteMany();
      const { id } = await submitRequest();
      const version = await createVersion();
      const cookie = await signedInOperations();
      await approve(cookie, id, version.id);

      await saveEnterpriseBankTransfer(moduleRef);
      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(200);
      expect(await prisma.enterpriseInvoice.count()).toBe(1);
    });

    it("an already decided request is still 409 with its own message, not the settings one", async () => {
      const { id } = await submitRequest();
      const version = await createVersion();
      const cookie = await signedInOperations();
      await approve(cookie, id, version.id);
      await prisma.platformSetting.deleteMany();

      const actual = await approve(cookie, id, version.id);

      expect(actual.statusCode).toBe(409);
      expect(actual.json().message).toBe("Enterprise request is already decided");
    });
  });

  describe("AC5: the requester reads their own request", () => {
    it("shows the invoice with the bank details and paid status, and none of the staff-only fields", async () => {
      const { user, id } = await submitRequest();
      const version = await createVersion();
      await approve(await signedInOperations(), id, version.id);
      await saveEnterpriseBankTransfer(moduleRef, CHANGED_DETAILS);

      const actual = await readOwn(user, id);

      expect(actual.statusCode).toBe(200);
      const body: Json = actual.json();
      expect(body).toMatchObject({ id, status: "approved", proposal: { bundleVersionId: version.id } });
      expect(body.invoice).toMatchObject({ amountRupiah: 41_359_000, paidAt: null, bankTransfer: BANK_TRANSFER_DETAILS });
      expect(Object.keys(body).sort()).toEqual(["createdAt", "id", "invoice", "proposal", "status"]);
      expect(Object.keys(body.invoice)).not.toEqual(expect.arrayContaining(["paidByAdminId"]));
      expect(JSON.stringify(body)).not.toMatch(/decidedByAdminId|paidByAdminId|proofReference|dewi@/);
    });

    it("D627: a rejected request shows its status but never the staff's reject reason", async () => {
      const { user, id } = await submitRequest();
      const cookie = await signedInOperations();
      await app.inject({ method: "POST", url: `/admin/enterprise-requests/${id}/reject`, headers: { ...BACK_OFFICE_ORIGIN, cookie }, payload: { reason: "Internal note: not a fit" } });

      const actual = await readOwn(user, id);

      expect(actual.statusCode).toBe(200);
      const body: Json = actual.json();
      expect(body).toMatchObject({ id, status: "rejected", proposal: null, invoice: null });
      expect(body).not.toHaveProperty("rejectReason");
      expect(JSON.stringify(body)).not.toContain("Internal note");
    });

    it("a submitted request has no proposal and no invoice yet", async () => {
      const { user, id } = await submitRequest();

      const actual = await readOwn(user, id);

      expect(actual.json()).toMatchObject({ id, status: "submitted", proposal: null, invoice: null });
    });

    it("another product user gets 404, an unknown id gets the same 404, and no session gets 401", async () => {
      const { id } = await submitRequest();
      const other = await createUser(prisma, { email: "other@example.test" });

      const otherUser = await readOwn(other, id);
      const unknown = await readOwn(other, randomUUID());
      const signedOut = await app.inject({ method: "GET", url: `/enterprise-requests/${id}` });

      expect([otherUser.statusCode, unknown.statusCode, signedOut.statusCode]).toEqual([404, 404, 401]);
      expect(otherUser.json()).toEqual(unknown.json());
    });
  });
});
