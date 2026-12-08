import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { CreditPayerService } from "../../billing/service/credit-payer.service";
import { PurchaseSnapshotTransferRepository } from "../../offers/repository/purchase-snapshot-transfer.repository";
import { EntitlementService } from "../../offers/service/entitlement.service";
import { PrismaService } from "../../prisma/prisma.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { ENTERPRISE_WORKSPACE_SEATS } from "../../workspace/config/enterprise-workspace-seats";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { addWorkspaceMember, seedTransferableCompany } from "../../../../test/company-transfer-seed";
import { CompanyRoleService } from "./company-role.service";
import { CompanyTransferService } from "./company-transfer.service";

// RNX-56: the company transfer on the test database (option A, D615, D616): owner_user_id, the workspace move with its
// member rows, the Enterprise snapshots' transfer rows read through the holder, the role check, D610's refused targets,
// the rollback of a failed transfer and two racing transfers. Real services and repositories.

describe("RNX-56: a company transfer (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let transfers: CompanyTransferService;
  let roles: CompanyRoleService;
  let entitlements: EntitlementService;
  let quota: WorkspaceQuotaService;
  let payer: CreditPayerService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [CompanyTransferService, CompanyRoleService] }));
    transfers = moduleRef.get(CompanyTransferService);
    roles = moduleRef.get(CompanyRoleService);
    entitlements = moduleRef.get(EntitlementService);
    quota = moduleRef.get(WorkspaceQuotaService);
    payer = moduleRef.get(CreditPayerService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  const rightsOf = async (userId: string, companyId: string) => ({
    viewUsage: await roles.canDo(userId, companyId, "viewUsage"),
    topUp: await roles.canDo(userId, companyId, "topUp"),
    transfer: await roles.canDo(userId, companyId, "transfer"),
  });
  const NONE = { viewUsage: false, topUp: false, transfer: false };
  const OWNER = { viewUsage: true, topUp: true, transfer: true };

  /** Everything a transfer writes, to compare before and after a refused or rolled-back one. */
  const snapshotState = async () => ({
    companies: await prisma.company.findMany({ orderBy: { id: "asc" } }),
    workspaces: await prisma.workspace.findMany({ select: { id: true, ownerId: true, status: true, deletedAt: true }, orderBy: { id: "asc" } }),
    members: await prisma.workspaceMember.findMany({ select: { workspaceId: true, userId: true, role: true, status: true }, orderBy: [{ workspaceId: "asc" }, { userId: "asc" }] }),
    transfers: await prisma.purchaseSnapshotTransfer.count(),
  });

  /** Whether the Enterprise gates let this user through: collaboration, every model tier, the seats. */
  const enterpriseGates = async (userId: string) => ({
    collaboration: await entitlements.requireCollaboration(userId).then(() => true, () => false),
    frontierTier: await entitlements.requireModelTier(userId, "frontier").then(() => true, () => false),
    seats: await quota.getMaxUsers(userId),
  });

  describe("AC1: the owner transfers to a member", () => {
    it("owner_user_id is the new owner; the check gives them the owner rights and the previous owner none; a later transfer by the previous owner is 403", async () => {
      const { owner, company, member } = await seedTransferableCompany(prisma);
      expect(await rightsOf(owner.id, company.id)).toEqual(OWNER);

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });

      expect((await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).ownerUserId).toBe(member.id);
      expect(await rightsOf(member.id, company.id)).toEqual(OWNER);
      expect(await rightsOf(owner.id, company.id)).toEqual(NONE);
      const before = await snapshotState();
      await expect(transfers.transfer({ actorUserId: owner.id, toUserId: member.id })).rejects.toBeInstanceOf(ForbiddenException);
      expect(await snapshotState()).toEqual(before);
    });
  });

  describe("AC2: the second admin", () => {
    it("transfers the company to a member; the check gave them top-up and transfer, never usage", async () => {
      const { owner, company, workspace, member } = await seedTransferableCompany(prisma);
      const secondAdmin = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, secondAdmin.id);
      await prisma.company.update({ where: { id: company.id }, data: { secondAdminUserId: secondAdmin.id } });
      expect(await rightsOf(secondAdmin.id, company.id)).toEqual({ viewUsage: false, topUp: true, transfer: true });

      await transfers.transfer({ actorUserId: secondAdmin.id, toUserId: member.id });

      const after = await prisma.company.findUniqueOrThrow({ where: { id: company.id } });
      expect([after.ownerUserId, after.secondAdminUserId]).toEqual([member.id, secondAdmin.id]);
      expect(await rightsOf(owner.id, company.id)).toEqual(NONE);
    });

    it("the second admin as the target becomes the owner and the second-admin role is cleared (the CHECK forbids both)", async () => {
      const { owner, company, workspace } = await seedTransferableCompany(prisma);
      const secondAdmin = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, secondAdmin.id);
      await prisma.company.update({ where: { id: company.id }, data: { secondAdminUserId: secondAdmin.id } });

      await transfers.transfer({ actorUserId: owner.id, toUserId: secondAdmin.id });

      const after = await prisma.company.findUniqueOrThrow({ where: { id: company.id } });
      expect([after.ownerUserId, after.secondAdminUserId]).toEqual([secondAdmin.id, null]);
      expect(await rightsOf(owner.id, company.id)).toEqual(NONE);
    });
  });

  describe("AC3: a member who is neither the owner nor the second admin", () => {
    it("is refused with 403 and nothing changes", async () => {
      const { workspace, member } = await seedTransferableCompany(prisma);
      const other = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, other.id);
      const before = await snapshotState();

      await expect(transfers.transfer({ actorUserId: member.id, toUserId: other.id })).rejects.toBeInstanceOf(ForbiddenException);

      expect(await snapshotState()).toEqual(before);
    });
  });

  describe("AC6: the workspaces move with their members", () => {
    it("collaborators keep membership and collaboration; the archived workspace moves; the default one stays; agents keep their builders; the previous owner stays an active member", async () => {
      const { owner, workspace, archived, defaultWorkspace, member, agent } = await seedTransferableCompany(prisma);
      const collaborator = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, collaborator.id);
      await addWorkspaceMember(prisma, archived.id, collaborator.id);
      const collaboratorAgent = await createAgent(prisma, { userId: collaborator.id, workspaceId: workspace.id });

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });

      const owners = await prisma.workspace.findMany({ where: { id: { in: [workspace.id, archived.id, defaultWorkspace.id] } }, select: { id: true, ownerId: true, status: true } });
      expect(new Map(owners.map((w) => [w.id, [w.ownerId, w.status]]))).toEqual(
        new Map([
          [workspace.id, [member.id, "active"]],
          [archived.id, [member.id, "archived"]],
          [defaultWorkspace.id, [owner.id, "active"]],
        ]),
      );
      const rows = await prisma.workspaceMember.findMany({ where: { workspaceId: { in: [workspace.id, archived.id] } }, select: { workspaceId: true, userId: true, role: true, status: true } });
      expect(new Set(rows.map((r) => `${r.workspaceId}:${r.userId}:${r.role}:${r.status}`))).toEqual(
        new Set([
          `${workspace.id}:${member.id}:owner:active`,
          `${workspace.id}:${owner.id}:member:active`,
          `${workspace.id}:${collaborator.id}:member:active`,
          `${archived.id}:${member.id}:owner:active`,
          `${archived.id}:${owner.id}:member:active`,
          `${archived.id}:${collaborator.id}:member:active`,
        ]),
      );
      expect(await quota.isCollaborationAllowed(workspace.id)).toBe(true);
      const builders = await prisma.agent.findMany({ where: { id: { in: [agent.id, collaboratorAgent.id] } }, select: { id: true, userId: true } });
      expect(new Map(builders.map((a) => [a.id, a.userId]))).toEqual(new Map([[agent.id, owner.id], [collaboratorAgent.id, collaborator.id]]));
    });

    it("a soft-deleted workspace of the previous owner stays theirs", async () => {
      const { owner, member } = await seedTransferableCompany(prisma);
      const deleted = await createWorkspace(prisma, { ownerId: owner.id, deletedAt: new Date(), deletedById: owner.id });

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });

      const [row] = await prisma.$queryRaw<{ owner_id: string }[]>`SELECT owner_id FROM workspaces WHERE id = ${deleted.id}`;
      expect(row.owner_id).toBe(owner.id);
    });
  });

  describe("AC7 (D616): the Enterprise gates read the current holder", () => {
    it("the new owner passes collaboration, every tier, the seats and the payer; the previous owner does not; one transfer row per company snapshot", async () => {
      const { owner, company, enterprise, workspace, member } = await seedTransferableCompany(prisma);
      const renewal = await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true, displayOrder: 3, allowedTiers: ["standard", "frontier"] });
      expect(await enterpriseGates(member.id)).toEqual({ collaboration: false, frontierTier: false, seats: 0 });

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });

      expect(await enterpriseGates(member.id)).toEqual({ collaboration: true, frontierTier: true, seats: ENTERPRISE_WORKSPACE_SEATS });
      expect(await enterpriseGates(owner.id)).toEqual({ collaboration: false, frontierTier: false, seats: 0 });
      expect(await payer.resolvePayer(member.id, workspace.id)).toEqual({ companyId: company.id });
      const rows = await prisma.purchaseSnapshotTransfer.findMany({ orderBy: { snapshotId: "asc" } });
      expect(rows.map((r) => [r.snapshotId, r.fromUserId, r.toUserId, r.companyId, r.actorUserId])).toEqual(
        [enterprise.id, renewal.id].sort().map((id) => [id, owner.id, member.id, company.id, owner.id]),
      );
    });
  });

  describe("AC9 (D616): the transfer rows are append-only and purchase_snapshots is untouched", () => {
    it("UPDATE and DELETE on a transfer row are refused and the row stays; the snapshots keep their rows and contents", async () => {
      const { owner, member } = await seedTransferableCompany(prisma);
      await createPackageSnapshot(prisma, { userId: member.id });
      const snapshotsBefore = await prisma.purchaseSnapshot.findMany({ orderBy: { id: "asc" } });

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });

      expect(await prisma.purchaseSnapshot.findMany({ orderBy: { id: "asc" } })).toEqual(snapshotsBefore);
      const [row] = await prisma.purchaseSnapshotTransfer.findMany();
      await expect(prisma.$executeRaw`UPDATE purchase_snapshot_transfers SET to_user_id = ${owner.id}, from_user_id = ${member.id}`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRaw`DELETE FROM purchase_snapshot_transfers`).rejects.toThrow(/append-only/);
      expect(await prisma.purchaseSnapshotTransfer.findMany()).toEqual([row]);
    });
  });

  describe("AC10 (D616): the previous owner after the transfer", () => {
    it("is refused a collaboration invite, an Enterprise tier and the pool outside the company; keeps their personal snapshot, which got no transfer row", async () => {
      const { owner, company, member } = await seedTransferableCompany(prisma);
      const personal = await createPackageSnapshot(prisma, { userId: owner.id, displayOrder: 2, maxAgents: 7, allowedTiers: ["standard", "advanced"] });

      await transfers.transfer({ actorUserId: owner.id, toUserId: member.id });
      const later = await createWorkspace(prisma, { ownerId: owner.id });

      await expect(entitlements.requireCollaboration(owner.id)).rejects.toThrow();
      await expect(quota.requireOwnerCollaboration(later.id)).rejects.toThrow();
      await expect(entitlements.requireModelTier(owner.id, "premium")).rejects.toThrow();
      await expect(entitlements.requireModelTier(owner.id, "advanced")).resolves.toBeUndefined();
      expect(await payer.resolvePayer(owner.id, later.id)).toEqual({ userId: owner.id });
      expect((await entitlements.getForUser(owner.id))?.snapshotId).toBe(personal.id);
      expect((await entitlements.getForUser(owner.id))?.maxAgents).toBe(7);
      expect(await prisma.purchaseSnapshotTransfer.count({ where: { snapshotId: personal.id } })).toBe(0);
      expect(await rightsOf(owner.id, company.id)).toEqual(NONE);
    });
  });

  describe("AC11 (D616): a transfer that fails after its transfer rows are written", () => {
    it("rolls back: no transfer row, no workspace move, no owner_user_id change", async () => {
      const { owner, member } = await seedTransferableCompany(prisma);
      const repository = moduleRef.get(PurchaseSnapshotTransferRepository);
      const original = repository.createCompanyTransfers.bind(repository);
      let written = -1;
      jest.spyOn(repository, "createCompanyTransfers").mockImplementation(async (input, tx) => {
        written = await original(input, tx);
        throw new Error("planted failure after the transfer rows");
      });
      const before = await snapshotState();

      await expect(transfers.transfer({ actorUserId: owner.id, toUserId: member.id })).rejects.toThrow("planted failure");

      expect(written).toBe(1);
      expect(await snapshotState()).toEqual(before);
    });
  });

  describe("D610: the target must be an active member of a live company workspace", () => {
    const expectRefused = async (actorUserId: string, toUserId: string) => {
      const before = await snapshotState();
      await expect(transfers.transfer({ actorUserId, toUserId })).rejects.toBeInstanceOf(BadRequestException);
      expect(await snapshotState()).toEqual(before);
    };

    it("a removed member is refused", async () => {
      const { owner, workspace } = await seedTransferableCompany(prisma);
      const removed = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, removed.id, "removed");
      await expectRefused(owner.id, removed.id);
    });

    it("an active member of a soft-deleted workspace only is refused", async () => {
      const { owner } = await seedTransferableCompany(prisma);
      const deleted = await createWorkspace(prisma, { ownerId: owner.id, deletedAt: new Date(), deletedById: owner.id });
      const target = await createUser(prisma);
      await addWorkspaceMember(prisma, deleted.id, target.id);
      await expectRefused(owner.id, target.id);
    });

    it("a non-member is refused, and so is a member of another owner's workspace only", async () => {
      const { owner } = await seedTransferableCompany(prisma);
      const outsider = await createUser(prisma);
      await expectRefused(owner.id, outsider.id);
      const elsewhere = await createWorkspace(prisma, { ownerId: outsider.id });
      const otherMember = await createUser(prisma);
      await addWorkspaceMember(prisma, elsewhere.id, otherMember.id);
      await expectRefused(owner.id, otherMember.id);
    });

    it("control: the same person as an active member is accepted", async () => {
      const { owner, workspace, company } = await seedTransferableCompany(prisma);
      const target = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, target.id);
      await transfers.transfer({ actorUserId: owner.id, toUserId: target.id });
      expect((await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).ownerUserId).toBe(target.id);
    });

    it("the owner as the target is refused; a target who owns another company is 409", async () => {
      const { owner, workspace } = await seedTransferableCompany(prisma);
      await expectRefused(owner.id, owner.id);
      const otherOwner = await createUser(prisma);
      await prisma.company.create({ data: { ownerUserId: otherOwner.id } });
      await addWorkspaceMember(prisma, workspace.id, otherOwner.id);
      await expect(transfers.transfer({ actorUserId: owner.id, toUserId: otherOwner.id })).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("race: the owner and the second admin transfer at the same time", () => {
    it("exactly one wins; the other is refused (409, or 403 when it reads the company after the winner) and leaves no trace", async () => {
      const { owner, company, workspace, member } = await seedTransferableCompany(prisma);
      const secondAdmin = await createUser(prisma);
      const other = await createUser(prisma);
      for (const user of [secondAdmin, other]) await addWorkspaceMember(prisma, workspace.id, user.id);
      await prisma.company.update({ where: { id: company.id }, data: { secondAdminUserId: secondAdmin.id } });

      const results = await Promise.allSettled([
        transfers.transfer({ actorUserId: owner.id, toUserId: member.id }),
        transfers.transfer({ actorUserId: secondAdmin.id, toUserId: other.id }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect([fulfilled.length, rejected.length]).toEqual([1, 1]);
      expect(rejected[0].reason instanceof ConflictException || rejected[0].reason instanceof ForbiddenException).toBe(true);
      const winner = results[0].status === "fulfilled" ? member.id : other.id;
      expect((await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).ownerUserId).toBe(winner);
      const rows = await prisma.purchaseSnapshotTransfer.findMany();
      expect(rows.map((r) => [r.fromUserId, r.toUserId])).toEqual([[owner.id, winner]]);
      expect((await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } })).ownerId).toBe(winner);
    });
  });
});
