import { Logger } from "@nestjs/common";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { EnterpriseRequestsModule } from "../enterprise-requests.module";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { asSessionUser } from "../../../../test/as-session-user";
import { createUser } from "../../../../test/factories";
import { findLeakedValues } from "../../../../test/find-leaked-values";

// RNX-32 AC2: POST /enterprise-requests, real HTTP (Fastify `inject`) on the test database. A signed-in user (the mocked
// Better Auth session, asSessionUser) stores one company profile (one row per request; a later request never rewrites an earlier one) and one
// request; a user who owns, or is the second admin of (RNX-56), a company that has a contract gets 409 and nothing is stored. Made-up values only.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

type Json = Record<string, unknown>;

const VALID_BODY = {
  companyName: "Acme Logistics",
  industry: "Logistics",
  sizeBand: "51-200",
  country: "ID",
  timezone: "Asia/Jakarta",
  toolsUsed: ["Slack", "Google Workspace"],
  expectedSeats: 40,
  useCases: "Customer support drafts and weekly reports.",
  contactName: "Dewi Example",
  workEmail: "  Dewi@Acme-Logistics.test ",
  phone: "+62 812 0000 0000",
  startTiming: "Next quarter",
};

describe("RNX-32 AC2: submit an Enterprise request (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ imports: [EnterpriseRequestsModule] }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(() => resetDatabase(prisma));
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => app?.close());

  const submit = (user: { id: string; email: string } | null, payload: unknown) =>
    app.inject({ method: "POST", url: "/enterprise-requests", headers: user ? asSessionUser(user) : {}, payload: payload as Json });
  /** What a refused submit must leave as it was. */
  const stored = async () => ({ profiles: await prisma.companyProfile.count(), requests: await prisma.enterpriseRequest.count() });
  /** A company owned by this user, with one contract on a fresh bundle version; returns the company id. */
  const giveCompanyWithContract = async (userId: string): Promise<string> => {
    const company = await prisma.company.create({ data: { ownerUserId: userId } });
    const bundle = await prisma.enterpriseBundle.create({ data: { name: `bundle-${company.id.slice(0, 8)}`, active: true } });
    const version = await prisma.enterpriseBundleVersion.create({ data: { bundleId: bundle.id, versionNumber: 1, monthlyPriceUsdCents: 100_000, createdBy: "test", reason: "RNX-32" } });
    await prisma.companyContract.create({ data: { companyId: company.id, bundleVersionId: version.id, seatLimit: 5, allowedTiers: ["standard"], whatsappEnabled: false } });
    return company.id;
  };

  it("a valid request (201) stores one request and one company profile, with the work email trimmed and lowercased", async () => {
    const inputUser = await createUser(prisma);

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(201);
    expect(actual.json()).toEqual({ id: expect.any(String), status: "submitted", createdAt: expect.any(String) });
    const requests = await prisma.enterpriseRequest.findMany();
    const profiles = await prisma.companyProfile.findMany();
    expect(requests).toHaveLength(1);
    expect(profiles).toHaveLength(1);
    expect(requests[0]).toMatchObject({ id: actual.json().id, userId: inputUser.id, companyProfileId: profiles[0].id, status: "submitted", proposedBundleVersionId: null, decidedAt: null });
    expect(profiles[0]).toMatchObject({
      ...VALID_BODY,
      userId: inputUser.id,
      workEmail: "dewi@acme-logistics.test",
      legalName: null,
      taxId: null,
      billingAddress: null,
    });
  });

  it("a second request by the same user adds a request and its own profile; the first profile is unchanged (an omitted startTiming is null)", async () => {
    const inputUser = await createUser(prisma);
    await submit(inputUser, VALID_BODY);
    const { startTiming: _omitted, ...withoutStart } = VALID_BODY;

    const actual = await submit(inputUser, { ...withoutStart, companyName: "Acme Logistics Group", expectedSeats: 60 });

    expect(actual.statusCode).toBe(201);
    expect(await prisma.enterpriseRequest.count()).toBe(2);
    const profiles = await prisma.companyProfile.findMany({ orderBy: { createdAt: "asc" } });
    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toMatchObject({ companyName: "Acme Logistics", expectedSeats: 40, startTiming: "Next quarter" });
    expect(profiles[1]).toMatchObject({ companyName: "Acme Logistics Group", expectedSeats: 60, startTiming: null });
  });

  it("a requester whose company already has a contract: 409, nothing stored", async () => {
    const inputUser = await createUser(prisma);
    await giveCompanyWithContract(inputUser.id);

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(409);
    expect(await stored()).toEqual({ profiles: 0, requests: 0 });
  });

  it("the second admin of a company that has a contract: 409, nothing stored", async () => {
    const inputOwner = await createUser(prisma);
    const companyId = await giveCompanyWithContract(inputOwner.id);
    const inputUser = await createUser(prisma);
    await prisma.company.update({ where: { id: companyId }, data: { secondAdminUserId: inputUser.id } });

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(409);
    expect(await stored()).toEqual({ profiles: 0, requests: 0 });
  });

  it("a requester who owns a company without a contract may submit (201)", async () => {
    const inputUser = await createUser(prisma);
    await prisma.company.create({ data: { ownerUserId: inputUser.id } });

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(201);
    expect(await stored()).toEqual({ profiles: 1, requests: 1 });
  });

  it("another user's company contract does not block this requester (201)", async () => {
    const inputOther = await createUser(prisma);
    await giveCompanyWithContract(inputOther.id);
    const inputUser = await createUser(prisma);

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(201);
  });

  it("not signed in: 401, nothing stored", async () => {
    const actual = await submit(null, VALID_BODY);

    expect(actual.statusCode).toBe(401);
    expect(await stored()).toEqual({ profiles: 0, requests: 0 });
  });

  it.each([
    ["an invalid work email", { ...VALID_BODY, workEmail: "not-an-email" }, ["workEmail"]],
    ["an unknown key (a status)", { ...VALID_BODY, status: "approved" }, [""]],
    ["no seats", { ...VALID_BODY, expectedSeats: 0 }, ["expectedSeats"]],
    ["31 tools", { ...VALID_BODY, toolsUsed: Array.from({ length: 31 }, (_, i) => `tool-${i}`) }, ["toolsUsed"]],
    ["a country that is not ISO 3166-1", { ...VALID_BODY, country: "XX" }, ["country"]],
    ["a time zone offset", { ...VALID_BODY, timezone: "+07:00" }, ["timezone"]],
    ["a phone with letters", { ...VALID_BODY, phone: "call me maybe" }, ["phone"]],
  ])("%s: the shared 400 shape, nothing stored", async (_case, inputBody, expectedFields) => {
    const inputUser = await createUser(prisma);

    const actual = await submit(inputUser, inputBody);

    expect(actual.statusCode).toBe(400);
    const body = actual.json();
    expect(body).toEqual({ error: { message: "Invalid request body", type: "invalid_request_error", details: expect.any(Object) } });
    for (const field of expectedFields.filter(Boolean)) expect(Object.keys(body.error.details)).toContain(field);
    expect(await stored()).toEqual({ profiles: 0, requests: 0 });
  });

  it("UU PDP: the log lines name ids only, never a profile field", async () => {
    const inputUser = await createUser(prisma);
    const logged: string[] = [];
    for (const level of ["log", "warn", "error", "debug", "verbose"] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
    }

    const actual = await submit(inputUser, VALID_BODY);

    expect(actual.statusCode).toBe(201);
    expect(logged.join("\n")).toContain(actual.json().id);
    expect(findLeakedValues(logged.join("\n"), ["Acme", "acme-logistics", "Dewi", VALID_BODY.phone, "Logistics", "Slack"])).toEqual([]);
  });
});
