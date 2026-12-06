import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { asSessionUser } from "../../../../test/as-session-user";
import { createAgent, createApiKey, createPackageSnapshot, createUser, testApiKey } from "../../../../test/factories";
import { EntitlementService } from "../service/entitlement.service";
import { MyEntitlementsService } from "../service/my-entitlements.service";
import { EntitlementsController } from "./entitlements.controller";

// RNX-76 B3b (Q4): GET /entitlements/me, the numbers behind the UI limit pills, on the test database. The session is
// the mocked Better Auth one (asSessionUser); an API key is refused by the session-only route.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

const FREE_SHAPE = {
  packageName: null,
  agents: { used: 0, limit: 0 },
  connectedToolsPerAgent: 0,
  apiAccess: false,
  channels: [],
  tiers: ["standard"],
  collaborationEnabled: false,
  nextPackage: null,
  lockedTiers: [
    { tier: "advanced", nextPackage: null },
    { tier: "premium", nextPackage: null },
    { tier: "frontier", nextPackage: null },
  ],
  apiAccessNextPackage: null,
  whatsappEnabled: false,
};

describe("GET /entitlements/me (RNX-76 B3b, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [EntitlementsController],
      providers: [MyEntitlementsService, EntitlementService],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => app?.close());

  const getMine = (user: { id: string; email: string }) =>
    app.inject({ method: "GET", url: "/entitlements/me", headers: asSessionUser(user) });

  it("no package: zero limits, no API access, no channels, only the cheapest tier, no next package when none is listed", async () => {
    const inputUser = await createUser(prisma);

    const actual = await getMine(inputUser);

    expect(actual.statusCode).toBe(200);
    expect(actual.json()).toEqual(FREE_SHAPE);
  });

  it("RNX-430: whatsappEnabled follows WHATSAPP_ENABLED (false unless \"true\"), so the UI can hide the WhatsApp option", async () => {
    const inputUser = await createUser(prisma);
    process.env.WHATSAPP_ENABLED = "true";

    const actualOn = await getMine(inputUser);
    delete process.env.WHATSAPP_ENABLED;
    const actualOff = await getMine(inputUser);

    expect([actualOn.json().whatsappEnabled, actualOff.json().whatsappEnabled]).toEqual([true, false]);
  });

  it("no package with a listed package: it is the next package", async () => {
    const inputUser = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: (await createUser(prisma)).id, name: "Starter", displayOrder: 1, maxAgents: 3 });

    const actual = await getMine(inputUser);

    expect(actual.json()).toEqual({ ...FREE_SHAPE, nextPackage: "Starter" });
  });

  it("one package: its limits, the user's own agents only, and the next listed package with more agents", async () => {
    const inputUser = await createUser(prisma);
    const otherUser = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: inputUser.id, name: "Starter", displayOrder: 1, maxAgents: 3, maxConnectedTools: 2, allowedChannels: ["web"] });
    await createPackageSnapshot(prisma, { userId: otherUser.id, name: "Pro", displayOrder: 2, maxAgents: 10 });
    await createAgent(prisma, { userId: inputUser.id });
    await createAgent(prisma, { userId: inputUser.id });
    await createAgent(prisma, { userId: otherUser.id });

    const actual = await getMine(inputUser);

    expect(actual.statusCode).toBe(200);
    expect(actual.json()).toEqual({
      packageName: "Starter",
      agents: { used: 2, limit: 3 },
      connectedToolsPerAgent: 2,
      apiAccess: false,
      channels: ["web"],
      tiers: ["standard"],
      collaborationEnabled: false,
      nextPackage: "Pro",
      lockedTiers: FREE_SHAPE.lockedTiers,
      apiAccessNextPackage: null,
      whatsappEnabled: false,
    });
  });

  it("two packages: the aggregated values (largest limits, any API access, any collaboration, union of channels and tiers)", async () => {
    const inputUser = await createUser(prisma);
    const otherUser = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: inputUser.id, name: "Starter", displayOrder: 1, maxAgents: 3, maxConnectedTools: 1, allowedChannels: ["web"], allowedTiers: ["standard"] });
    await createPackageSnapshot(prisma, { userId: inputUser.id, name: "Pro", displayOrder: 2, maxAgents: 10, maxConnectedTools: 5, apiAccess: true, allowedChannels: ["whatsapp"], allowedTiers: ["premium"], collaborationEnabled: true });
    await createPackageSnapshot(prisma, { userId: otherUser.id, name: "Max", displayOrder: 3, maxAgents: 20 });

    const actual = await getMine(inputUser);

    expect(actual.json()).toEqual({
      packageName: "Pro",
      agents: { used: 0, limit: 10 },
      connectedToolsPerAgent: 5,
      apiAccess: true,
      channels: ["web", "whatsapp"],
      tiers: ["standard", "premium"],
      collaborationEnabled: true,
      nextPackage: "Max",
      lockedTiers: [{ tier: "advanced", nextPackage: null }, { tier: "frontier", nextPackage: null }],
      apiAccessNextPackage: null,
      whatsappEnabled: false,
    });
  });

  it("Q5 hints: each locked tier and API access name the next package that grants them, not the next package with more agents", async () => {
    const inputUser = await createUser(prisma);
    const catalogOwner = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: inputUser.id, name: "Starter", displayOrder: 1, maxAgents: 3, allowedTiers: ["standard"] });
    await createPackageSnapshot(prisma, { userId: catalogOwner.id, name: "Pro", displayOrder: 2, maxAgents: 10, allowedTiers: ["standard", "advanced"] });
    await createPackageSnapshot(prisma, { userId: catalogOwner.id, name: "Enterprise", displayOrder: 3, maxAgents: 100, apiAccess: true, allowedTiers: ["standard", "advanced", "premium", "frontier"] });

    const actual = await getMine(inputUser);

    expect(actual.statusCode).toBe(200);
    expect(actual.json()).toMatchObject({
      tiers: ["standard"],
      nextPackage: "Pro",
      lockedTiers: [
        { tier: "advanced", nextPackage: "Pro" },
        { tier: "premium", nextPackage: "Enterprise" },
        { tier: "frontier", nextPackage: "Enterprise" },
      ],
      apiAccess: false,
      apiAccessNextPackage: "Enterprise",
    });
  });

  it("Q5 hints: a user with API access and every tier gets no locked tiers and no API hint, even when a later package grants both", async () => {
    const inputUser = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: inputUser.id, name: "Enterprise", displayOrder: 3, maxAgents: 100, apiAccess: true, allowedTiers: ["standard", "advanced", "premium", "frontier"] });
    await createPackageSnapshot(prisma, { userId: (await createUser(prisma)).id, name: "Max", displayOrder: 4, maxAgents: 200, apiAccess: true, allowedTiers: ["standard", "advanced", "premium", "frontier"] });

    const actual = await getMine(inputUser);

    expect(actual.json()).toMatchObject({ apiAccess: true, lockedTiers: [], apiAccessNextPackage: null });
  });

  it("a top-up alone is not a package: the free shape", async () => {
    const inputUser = await createUser(prisma);
    const pack = await prisma.topUpPack.create({ data: { name: "Top-up", active: true } });
    const version = await prisma.topUpPackVersion.create({ data: { packId: pack.id, versionNumber: 1, creditsGranted: 10, priceUsdCents: 100, createdBy: "test", reason: "RNX-76" } });
    await prisma.purchaseSnapshot.create({
      data: {
        buyerUserId: inputUser.id, topUpPackVersionId: version.id, priceUsdCents: 100, exchangeRate: 16500, exchangeRateDate: new Date("2026-01-01"),
        exchangeRateSource: "test", priceRupiah: 165000, creditsGranted: 10,
      },
    });

    const actual = await getMine(inputUser);

    expect(actual.json()).toEqual(FREE_SHAPE);
  });

  it("without a credential: 401", async () => {
    const actual = await app.inject({ method: "GET", url: "/entitlements/me" });

    expect(actual.statusCode).toBe(401);
  });

  it("with an API key: 403, the route is for the session only", async () => {
    const inputUser = await createUser(prisma);
    await createApiKey(prisma, inputUser.id, { apiKey: testApiKey("rnx76-b3b") });

    const actual = await app.inject({ method: "GET", url: "/entitlements/me", headers: { authorization: `Bearer ${testApiKey("rnx76-b3b")}` } });

    expect(actual.statusCode).toBe(403);
  });
});
