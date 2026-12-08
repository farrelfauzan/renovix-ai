import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser, createWorkspace } from "../../../../test/factories";
import { addWorkspaceMember, seedTransferableCompany } from "../../../../test/company-transfer-seed";
import { CompanyAdminService } from "./company-admin.service";
import { CompanyRoleService } from "./company-role.service";

// RNX-56 (D591): the company's second admin on the test database: at most one (AC 4, a conditional update, so two
// concurrent adds leave one), set and cleared by the owner only, an active member of a live company workspace (D610);
// and what GET /companies/me shows. Real services and repositories.

describe("RNX-56: the company's second admin (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let admin: CompanyAdminService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [CompanyAdminService, CompanyRoleService] }));
    admin = moduleRef.get(CompanyAdminService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  const secondAdminOf = async (companyId: string) => (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).secondAdminUserId;

  /** A company and two more active members of its workspace. */
  const seed = async () => {
    const seeded = await seedTransferableCompany(prisma);
    const first = await createUser(prisma);
    const second = await createUser(prisma);
    for (const user of [first, second]) await addWorkspaceMember(prisma, seeded.workspace.id, user.id);
    return { ...seeded, first, second };
  };

  it("the owner sets an active member as second admin, and clears it", async () => {
    const { owner, company, first } = await seed();

    await admin.setSecondAdmin(owner.id, first.id);
    const afterSet = await secondAdminOf(company.id);
    await admin.clearSecondAdmin(owner.id);

    expect([afterSet, await secondAdminOf(company.id)]).toEqual([first.id, null]);
  });

  describe("AC4: a company that already has a second admin", () => {
    it("refuses another with 409 and writes nothing", async () => {
      const { owner, company, first, second } = await seed();
      await admin.setSecondAdmin(owner.id, first.id);
      const before = await prisma.company.findMany();

      await expect(admin.setSecondAdmin(owner.id, second.id)).rejects.toBeInstanceOf(ConflictException);

      expect(await prisma.company.findMany()).toEqual(before);
      expect(await secondAdminOf(company.id)).toBe(first.id);
    });

    it("race: two concurrent adds leave exactly one second admin; the other is 409", async () => {
      const { owner, company, first, second } = await seed();

      const results = await Promise.allSettled([admin.setSecondAdmin(owner.id, first.id), admin.setSecondAdmin(owner.id, second.id)]);

      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
      expect(await secondAdminOf(company.id)).toBe(results[0].status === "fulfilled" ? first.id : second.id);
    });
  });

  describe("only the owner manages the second admin", () => {
    it("the second admin and a member are refused with 403 (set and clear); nothing changes", async () => {
      const { owner, company, member, first, second } = await seed();
      await admin.setSecondAdmin(owner.id, first.id);

      await expect(admin.clearSecondAdmin(first.id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(admin.clearSecondAdmin(member.id)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(admin.setSecondAdmin(member.id, second.id)).rejects.toBeInstanceOf(ForbiddenException);

      expect(await secondAdminOf(company.id)).toBe(first.id);
    });
  });

  describe("D610: the second admin must be an active member of a live company workspace", () => {
    it("a removed member, a member of a soft-deleted workspace only, a non-member and the owner are refused with 400; nothing written", async () => {
      const { owner, company, workspace } = await seed();
      const removed = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, removed.id, "removed");
      const deleted = await createWorkspace(prisma, { ownerId: owner.id, deletedAt: new Date(), deletedById: owner.id });
      const deletedOnly = await createUser(prisma);
      await addWorkspaceMember(prisma, deleted.id, deletedOnly.id);
      const outsider = await createUser(prisma);

      for (const userId of [removed.id, deletedOnly.id, outsider.id, owner.id]) {
        await expect(admin.setSecondAdmin(owner.id, userId)).rejects.toBeInstanceOf(BadRequestException);
      }

      expect(await secondAdminOf(company.id)).toBeNull();
    });

    it("a person who already manages another company is refused with 409", async () => {
      const { owner, company, workspace } = await seed();
      const otherOwner = await createUser(prisma);
      await prisma.company.create({ data: { ownerUserId: otherOwner.id } });
      await addWorkspaceMember(prisma, workspace.id, otherOwner.id);

      await expect(admin.setSecondAdmin(owner.id, otherOwner.id)).rejects.toBeInstanceOf(ConflictException);

      expect(await secondAdminOf(company.id)).toBeNull();
    });
  });

  describe("GET /companies/me's view", () => {
    it("the owner sees all rights, the second admin no usage, everyone else null; members are the company workspaces' active members", async () => {
      const { owner, company, member, first, second } = await seed();
      await admin.setSecondAdmin(owner.id, first.id);

      const actualOwner = await admin.getMine(owner.id);
      const actualSecondAdmin = await admin.getMine(first.id);
      const actualMember = await admin.getMine(member.id);

      expect(actualOwner.company?.rights).toEqual({ viewUsage: true, topUp: true, transfer: true, manageSecondAdmin: true });
      expect(actualSecondAdmin.company?.rights).toEqual({ viewUsage: false, topUp: true, transfer: true, manageSecondAdmin: false });
      expect(actualMember).toEqual({ company: null });
      expect(actualOwner.company?.id).toBe(company.id);
      expect(actualOwner.company?.owner).toEqual({ id: owner.id, name: null, email: owner.email });
      expect(actualOwner.company?.secondAdmin?.id).toBe(first.id);
      expect(new Set(actualOwner.company?.members.map((m) => m.id))).toEqual(new Set([member.id, first.id, second.id]));
    });
  });
});
