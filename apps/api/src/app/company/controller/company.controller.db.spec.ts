import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { CompanyRepository } from "../../billing/repository/company.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { COMPANY_MESSAGES } from "../config/company-messages";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { asSessionUser } from "../../../../test/as-session-user";
import { createUser } from "../../../../test/factories";
import { addWorkspaceMember, seedTransferableCompany } from "../../../../test/company-transfer-seed";
import { CompanyAdminService } from "../service/company-admin.service";
import { CompanyRoleService } from "../service/company-role.service";
import { CompanyTransferService } from "../service/company-transfer.service";
import { CompanyController } from "./company.controller";

// RNX-56: the company routes through real HTTP (Fastify inject), the real AccessGuard and the mocked Better Auth
// session (asSessionUser), on the test database: the transfer (AC 1-3), the second admin (AC 4), GET /companies/me.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

type User = { id: string; email: string };

describe("RNX-56: /companies/me (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [CompanyController],
      providers: [CompanyAdminService, CompanyRoleService, CompanyTransferService],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(() => resetDatabase(prisma));

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => app?.close());

  const transfer = (user: User, payload: object) => app.inject({ method: "POST", url: "/companies/me/transfer", headers: asSessionUser(user), payload });
  const setSecondAdmin = (user: User, userId: string) =>
    app.inject({ method: "PUT", url: "/companies/me/second-admin", headers: asSessionUser(user), payload: { userId } });
  const ownerOf = async (companyId: string) => (await prisma.company.findUniqueOrThrow({ where: { id: companyId } })).ownerUserId;
  const workspaceOwners = async () => (await prisma.workspace.findMany({ select: { id: true, ownerId: true }, orderBy: { id: "asc" } }));

  describe("AC1: the owner transfers, then the previous owner tries again", () => {
    it("204 and owner_user_id is the new owner; the previous owner's next transfer is 403", async () => {
      const { owner, company, member, workspace } = await seedTransferableCompany(prisma);
      const other = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, other.id);

      const actual = await transfer(owner, { toUserId: member.id });
      const actualAgain = await transfer(owner, { toUserId: other.id });

      expect([actual.statusCode, actualAgain.statusCode]).toEqual([204, 403]);
      expect(await ownerOf(company.id)).toBe(member.id);
      expect(await prisma.purchaseSnapshotTransfer.count()).toBe(1);
    });
  });

  describe("AC2: the second admin transfers through the API", () => {
    it("204 and the member owns the company", async () => {
      const { owner, company, member, workspace } = await seedTransferableCompany(prisma);
      const secondAdmin = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, secondAdmin.id);
      expect((await setSecondAdmin(owner, secondAdmin.id)).statusCode).toBe(204);

      const actual = await transfer(secondAdmin, { toUserId: member.id });

      expect(actual.statusCode).toBe(204);
      expect(await ownerOf(company.id)).toBe(member.id);
    });
  });

  describe("AC3: a member who is neither the owner nor the second admin", () => {
    it("403 and nothing changes", async () => {
      const { owner, company, member, workspace } = await seedTransferableCompany(prisma);
      const other = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, other.id);
      const ownersBefore = await workspaceOwners();

      const actual = await transfer(member, { toUserId: other.id });

      expect(actual.statusCode).toBe(403);
      expect(await ownerOf(company.id)).toBe(owner.id);
      expect(await workspaceOwners()).toEqual(ownersBefore);
      expect(await prisma.purchaseSnapshotTransfer.count()).toBe(0);
    });
  });

  describe("AC4: a second second admin", () => {
    it("409 and the first stays", async () => {
      const { owner, company, member, workspace } = await seedTransferableCompany(prisma);
      const other = await createUser(prisma);
      await addWorkspaceMember(prisma, workspace.id, other.id);
      await setSecondAdmin(owner, member.id);

      const actual = await setSecondAdmin(owner, other.id);

      expect(actual.statusCode).toBe(409);
      expect((await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).secondAdminUserId).toBe(member.id);
    });
  });

  it("DELETE /companies/me/second-admin: the owner 204, the second admin 403", async () => {
    const { owner, company, member } = await seedTransferableCompany(prisma);
    await setSecondAdmin(owner, member.id);

    const bySecondAdmin = await app.inject({ method: "DELETE", url: "/companies/me/second-admin", headers: asSessionUser(member) });
    const byOwner = await app.inject({ method: "DELETE", url: "/companies/me/second-admin", headers: asSessionUser(owner) });

    expect([bySecondAdmin.statusCode, byOwner.statusCode]).toEqual([403, 204]);
    expect((await prisma.company.findUniqueOrThrow({ where: { id: company.id } })).secondAdminUserId).toBeNull();
  });

  it("an invalid body (unknown key, not a uuid) is the one 400 shape; nothing changes", async () => {
    const { owner, company, member } = await seedTransferableCompany(prisma);

    const extraKey = await transfer(owner, { toUserId: member.id, role: "owner" });
    const notUuid = await transfer(owner, { toUserId: "someone" });

    expect([extraKey.statusCode, notUuid.statusCode]).toEqual([400, 400]);
    expect(extraKey.json().error.message).toBe("Invalid request body");
    expect(await ownerOf(company.id)).toBe(owner.id);
  });

  it("GET /companies/me: the owner's company; null for a member; 401 or 403 without a session", async () => {
    const { owner, company, member } = await seedTransferableCompany(prisma);

    const actualOwner = await app.inject({ method: "GET", url: "/companies/me", headers: asSessionUser(owner) });
    const actualMember = await app.inject({ method: "GET", url: "/companies/me", headers: asSessionUser(member) });
    const actualAnonymous = await app.inject({ method: "GET", url: "/companies/me" });

    expect(actualOwner.statusCode).toBe(200);
    expect(actualOwner.json().company.id).toBe(company.id);
    expect(actualOwner.json().company.members).toEqual([{ id: member.id, name: null, email: member.email }]);
    expect(actualMember.json()).toEqual({ company: null });
    expect([401, 403]).toContain(actualAnonymous.statusCode);
  });

  describe("race: two companies name the same person at the same time (the unique indexes decide)", () => {
    /**
     * Two companies, each with `target` as an active member of its workspace. The service's early check on the target
     * is made to see no company, so both writes reach the database and only the unique index can stop the second.
     */
    const seedTwoCompaniesSharing = async () => {
      const first = await seedTransferableCompany(prisma);
      const second = await seedTransferableCompany(prisma);
      const target = await createUser(prisma);
      for (const { workspace } of [first, second]) await addWorkspaceMember(prisma, workspace.id, target.id);
      const companies = moduleRef.get(CompanyRepository);
      const original = companies.findManagedCompany.bind(companies);
      jest.spyOn(companies, "findManagedCompany").mockImplementation((userId, tx) => (userId === target.id ? Promise.resolve(null) : original(userId, tx)) as ReturnType<typeof original>);
      return { first, second, target };
    };

    it("two transfers to the same target: one 204, the other 409 (not 500) and its company is unchanged", async () => {
      const { first, second, target } = await seedTwoCompaniesSharing();

      const [a, b] = await Promise.all([transfer(first.owner, { toUserId: target.id }), transfer(second.owner, { toUserId: target.id })]);

      expect([a.statusCode, b.statusCode].sort()).toEqual([204, 409]);
      const loser = a.statusCode === 409 ? { seeded: first, res: a } : { seeded: second, res: b };
      expect(loser.res.json().message).toBe(COMPANY_MESSAGES.managesOtherCompany);
      expect(await ownerOf(loser.seeded.company.id)).toBe(loser.seeded.owner.id);
      const loserWorkspaces = await prisma.workspace.findMany({ where: { id: { in: [loser.seeded.workspace.id, loser.seeded.archived.id] } }, select: { ownerId: true } });
      expect(loserWorkspaces.map((w) => w.ownerId)).toEqual([loser.seeded.owner.id, loser.seeded.owner.id]);
      expect(await prisma.purchaseSnapshotTransfer.count({ where: { companyId: loser.seeded.company.id } })).toBe(0);
    });

    it("two companies make the same person second admin: one 204, the other 409 (not 500) and its company is unchanged", async () => {
      const { first, second, target } = await seedTwoCompaniesSharing();

      const [a, b] = await Promise.all([setSecondAdmin(first.owner, target.id), setSecondAdmin(second.owner, target.id)]);

      expect([a.statusCode, b.statusCode].sort()).toEqual([204, 409]);
      const loser = a.statusCode === 409 ? { seeded: first, res: a } : { seeded: second, res: b };
      expect(loser.res.json().message).toBe(COMPANY_MESSAGES.managesOtherCompany);
      expect((await prisma.company.findUniqueOrThrow({ where: { id: loser.seeded.company.id } })).secondAdminUserId).toBeNull();
    });
  });
});
