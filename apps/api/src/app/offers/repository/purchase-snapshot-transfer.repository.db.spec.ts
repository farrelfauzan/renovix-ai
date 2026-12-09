import { TestingModule } from "@nestjs/testing";
import { UserRepository } from "../../auth/repository/user.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { TransactionService } from "../../prisma/transaction.service";
import { EntitlementService } from "../service/entitlement.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createPackageSnapshot, createUser } from "../../../../test/factories";
import { PurchaseSnapshotRepository } from "./purchase-snapshot.repository";
import { PurchaseSnapshotTransferRepository } from "./purchase-snapshot-transfer.repository";

// RNX-56 (D616): the one holder helper on the test database. A snapshot's holder is the to-user of its latest transfer
// row, or its buyer; the entitlement merge (every Enterprise gate), the D36 top-up gate and the back-office user list
// read the holder. A company's snapshots are the previous owner's held package snapshots with collaboration enabled.

describe("RNX-56: who holds a purchase snapshot (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let transfers: PurchaseSnapshotTransferRepository;
  let snapshots: PurchaseSnapshotRepository;
  let entitlements: EntitlementService;
  let users: UserRepository;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({}));
    transfers = moduleRef.get(PurchaseSnapshotTransferRepository);
    snapshots = moduleRef.get(PurchaseSnapshotRepository);
    entitlements = moduleRef.get(EntitlementService);
    users = moduleRef.get(UserRepository);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  /** Hands `from`'s company snapshots to `to` (a company row is needed for the foreign key); returns the rows written. */
  const handOver = async (fromUserId: string, toUserId: string) => {
    const company = await prisma.company.upsert({ where: { ownerUserId: fromUserId }, create: { ownerUserId: fromUserId }, update: {} });
    return moduleRef.get(TransactionService).run((tx) => transfers.createCompanyTransfers({ companyId: company.id, fromUserId, toUserId, actorUserId: fromUserId }, tx));
  };
  const enterpriseFor = (userId: string) =>
    createPackageSnapshot(prisma, { userId, name: "Enterprise", displayOrder: 3, maxAgents: 50, collaborationEnabled: true, allowedTiers: ["standard", "premium", "frontier"], allowedChannels: ["web", "whatsapp"] });

  it("the new owner's own Pro and the handed-over Enterprise snapshot merge; the previous owner keeps their personal Starter", async () => {
    const previous = await createUser(prisma);
    const next = await createUser(prisma);
    await enterpriseFor(previous.id);
    const starter = await createPackageSnapshot(prisma, { userId: previous.id, name: "Starter", displayOrder: 1, maxAgents: 3 });
    await createPackageSnapshot(prisma, { userId: next.id, name: "Pro", displayOrder: 2, maxAgents: 10, apiAccess: true, allowedTiers: ["standard", "advanced"] });

    const written = await handOver(previous.id, next.id);

    expect(written).toBe(1);
    const actualNext = await entitlements.getForUser(next.id);
    expect(actualNext).toMatchObject({ packageName: "Enterprise", maxAgents: 50, apiAccess: true, collaborationEnabled: true });
    expect(actualNext?.allowedTiers).toEqual(["advanced", "frontier", "premium", "standard"]);
    expect(actualNext?.allowedChannels).toEqual(["web", "whatsapp"]);
    const actualPrevious = await entitlements.getForUser(previous.id);
    expect(actualPrevious).toMatchObject({ snapshotId: starter.id, packageName: "Starter", maxAgents: 3, collaborationEnabled: false });
    expect(actualPrevious?.allowedTiers).toEqual(["standard"]);
  });

  it("the D36 top-up gate reads the holder: the previous owner without another package has none, the new owner has one", async () => {
    const previous = await createUser(prisma);
    const next = await createUser(prisma);
    await enterpriseFor(previous.id);

    await handOver(previous.id, next.id);

    expect([await snapshots.hasPackagePurchase(previous.id), await snapshots.hasPackagePurchase(next.id)]).toEqual([false, true]);
    expect(await entitlements.getForUser(previous.id)).toBeNull();
  });

  it("the latest transfer wins: A to B, then B to C, C holds it and A and B hold nothing", async () => {
    const [a, b, c] = [await createUser(prisma), await createUser(prisma), await createUser(prisma)];
    await enterpriseFor(a.id);

    await handOver(a.id, b.id);
    const second = await handOver(b.id, c.id);

    expect(second).toBe(1);
    expect((await entitlements.getForUser(c.id))?.collaborationEnabled).toBe(true);
    expect([await entitlements.getForUser(a.id), await entitlements.getForUser(b.id)]).toEqual([null, null]);
  });

  it("only collaboration snapshots are handed over: a personal snapshot gets no row", async () => {
    const previous = await createUser(prisma);
    const next = await createUser(prisma);
    const personal = await createPackageSnapshot(prisma, { userId: previous.id, name: "Pro", displayOrder: 2 });

    const written = await handOver(previous.id, next.id);

    expect(written).toBe(0);
    expect((await entitlements.getForUser(previous.id))?.snapshotId).toBe(personal.id);
    expect(await entitlements.getForUser(next.id)).toBeNull();
  });

  it("the back-office user list shows the package each user holds", async () => {
    const previous = await createUser(prisma);
    const next = await createUser(prisma);
    const enterprise = await enterpriseFor(previous.id);
    await createPackageSnapshot(prisma, { userId: previous.id, name: "Starter", displayOrder: 1 });

    await handOver(previous.id, next.id);

    const rows = await users.findAdminListRows({ limit: 10, offset: 0 });
    expect(new Map(rows.map((row) => [row.id, row.packageName]))).toEqual(new Map([[previous.id, "Starter"], [next.id, "Enterprise"]]));
    const enterpriseVersion = await prisma.purchaseSnapshot.findUniqueOrThrow({ where: { id: enterprise.id }, include: { packageVersion: true } });
    const filtered = await users.findAdminListRows({ packageId: enterpriseVersion.packageVersion?.packageId, limit: 10, offset: 0 });
    expect(filtered.map((row) => row.id)).toEqual([next.id]);
  });
});
