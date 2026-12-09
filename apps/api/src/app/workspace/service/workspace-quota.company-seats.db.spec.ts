import { randomBytes } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import type { Company, User, Workspace } from "@generated/prisma/client.js";
import { WorkspaceInviteService } from "./workspace-invite.service";
import { WorkspaceMemberService } from "./workspace-member.service";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { WorkspaceMemberRepository } from "../repository/workspace-member.repository";
import { ensureDefaultWorkspace } from "../repository/ensure-default-workspace";
import { ENTERPRISE_WORKSPACE_SEATS } from "../config/enterprise-workspace-seats";
import { hashToken } from "../utils/hash-token";
import { EmailJobService } from "../../email/service/email-job.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createCompanyPool } from "../../../../test/company-pool";
import { createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";

jest.mock("../../email/service/email-job.service", () => ({ EmailJobService: class {} }));

/** How long the first of two concurrent adds waits after its count for the second to count too (AC2). */
const RACE_HOLD_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * RNX-454 (D615): Enterprise seats are counted per company: one seat per distinct person who is the owner or an active
 * member of one of the owner's live workspaces (archived included, the hidden default one excluded), against the
 * current contract's seatLimit, with the company row locked in the transaction that writes the member. Test database.
 */
describe("RNX-454: Enterprise seats counted per company (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let invites: WorkspaceInviteService;
  let memberService: WorkspaceMemberService;
  let members: WorkspaceMemberRepository;
  let owner: User;
  let workspaceA: Workspace;
  let workspaceB: Workspace;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      providers: [
        WorkspaceInviteService,
        WorkspaceMemberService,
        WorkspaceQuotaService,
        { provide: EmailJobService, useValue: { enqueue: async () => undefined } },
      ],
    }));
    invites = moduleRef.get(WorkspaceInviteService);
    memberService = moduleRef.get(WorkspaceMemberService);
    members = moduleRef.get(WorkspaceMemberRepository);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    owner = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true });
    await ensureDefaultWorkspace(prisma, owner.id);
    workspaceA = await createOwnedWorkspace(owner.id);
    workspaceB = await createOwnedWorkspace(owner.id);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  /** A workspace of this owner with the owner's member row, as WorkspaceService creates it. */
  const createOwnedWorkspace = async (ownerId: string, data: Partial<Workspace> = {}): Promise<Workspace> => {
    const workspace = await createWorkspace(prisma, { ownerId, ...data });
    await addMember(workspace.id, ownerId, "active", "owner");
    return workspace;
  };

  const addMember = (workspaceId: string, userId: string, status = "active", role = "member") =>
    prisma.workspaceMember.create({ data: { workspaceId, userId, role, status, joinedAt: new Date() } });

  /** A new user who is an active member of each of these workspaces. */
  const createMemberOf = async (...workspaces: Workspace[]): Promise<User> => {
    const user = await createUser(prisma);
    for (const workspace of workspaces) await addMember(workspace.id, user.id);
    return user;
  };

  /** The owner's company with one contract of this seat limit, created at `createdAt`. */
  const createCompanyWithContract = async (seatLimit: number, createdAt = new Date()): Promise<Company> => {
    const company = await createCompanyPool(prisma, owner.id, 0);
    await addContract(company.id, seatLimit, createdAt);
    return company;
  };

  const addContract = async (companyId: string, seatLimit: number, createdAt: Date) => {
    const bundle = await prisma.enterpriseBundle.create({ data: { name: `bundle-${randomBytes(4).toString("hex")}`, active: true } });
    const version = await prisma.enterpriseBundleVersion.create({
      data: { bundleId: bundle.id, versionNumber: 1, createdBy: "test", reason: "RNX-454" },
    });
    return prisma.companyContract.create({
      data: { companyId, bundleVersionId: version.id, seatLimit, allowedTiers: ["standard"], whatsappEnabled: false, createdAt },
    });
  };

  /** A pending invite into this workspace for this user; returns its raw token. */
  const inviteTo = async (workspaceId: string, invitee: User): Promise<string> => {
    const token = randomBytes(32).toString("hex");
    await prisma.workspaceInvite.create({
      data: {
        workspaceId,
        email: invitee.email,
        emailNormalized: invitee.email,
        tokenHash: hashToken(token),
        role: "member",
        expiresAt: new Date(Date.now() + DAY_MS),
        invitedById: owner.id,
      },
    });
    return token;
  };

  const countRows = (userId: string): Promise<number> => prisma.workspaceMember.count({ where: { userId, status: "active" } });

  const countSeats = (): Promise<number> => members.countCompanySeats({ ownerUserId: owner.id });

  describe("AC1: the company's seat limit used across its workspaces", () => {
    beforeEach(async () => {
      await createCompanyWithContract(3);
      await createMemberOf(workspaceA);
      await createMemberOf(workspaceB);
    });

    it("accepting an invite into any of its workspaces is refused with a readable message, and no seat is written", async () => {
      const inputInvitee = await createUser(prisma);
      const inputToken = await inviteTo(workspaceA.id, inputInvitee);

      const actual = invites.acceptInvite(inputToken, inputInvitee.id);

      await expect(actual).rejects.toThrow(new BadRequestException("Your company has used all 3 seats. Remove a member to add someone new."));
      expect(await countRows(inputInvitee.id)).toBe(0);
      expect(await prisma.workspaceInvite.findFirstOrThrow({ where: { email: inputInvitee.email } })).toMatchObject({ status: "pending" });
    });

    it("reactivating a removed member is refused, and the row stays removed", async () => {
      const inputRemoved = await createUser(prisma);
      const removedRow = await addMember(workspaceB.id, inputRemoved.id, "removed");

      const actual = memberService.updateMember(workspaceB.id, removedRow.id, { status: "active" });

      await expect(actual).rejects.toThrow(/Your company has used all 3 seats/);
      expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: removedRow.id } })).toEqual(removedRow);
    });

    it("inviting a new email is refused, and no invite is written", async () => {
      const actual = invites.createInvite(workspaceB.id, owner.id, { email: "new-person@test.local", role: "member" });

      await expect(actual).rejects.toThrow(/Your company has used all 3 seats/);
      expect(await prisma.workspaceInvite.count()).toBe(0);
    });

    it("a person who already holds a seat can still join another company workspace (D615: one seat per person)", async () => {
      const seated = await prisma.workspaceMember.findFirstOrThrow({ where: { workspaceId: workspaceA.id, role: "member" } });
      const seatedUser = await prisma.user.findUniqueOrThrow({ where: { id: seated.userId } });
      const inputToken = await inviteTo(workspaceB.id, seatedUser);

      await invites.acceptInvite(inputToken, seatedUser.id);

      expect(await countRows(seatedUser.id)).toBe(2);
      expect(await countSeats()).toBe(3);
    });

    it("control: one more seat in the contract lets the same accept through", async () => {
      await prisma.companyContract.updateMany({ data: { seatLimit: 4 } });
      const inputInvitee = await createUser(prisma);
      const inputToken = await inviteTo(workspaceA.id, inputInvitee);

      await invites.acceptInvite(inputToken, inputInvitee.id);

      expect(await countRows(inputInvitee.id)).toBe(1);
    });
  });

  describe("AC2: two concurrent adds in two workspaces of the same company with one free seat", () => {
    it("exactly one is written: the second waits for the first's company-row lock, then counts its seat", async () => {
      await createCompanyWithContract(2);
      const inviteeA = await createUser(prisma);
      const inviteeB = await createUser(prisma);
      const tokenA = await inviteTo(workspaceA.id, inviteeA);
      const tokenB = await inviteTo(workspaceB.id, inviteeB);
      let markFirstCounted: () => void = () => undefined;
      let markSecondCounted: () => void = () => undefined;
      const firstCounted = new Promise<void>((resolve) => (markFirstCounted = resolve));
      const secondCounted = new Promise<void>((resolve) => (markSecondCounted = resolve));
      const countCompanySeats = members.countCompanySeats.bind(members);
      let calls = 0;
      // The first add holds after its count until the second has counted too (or RACE_HOLD_MS when the lock keeps the
      // second from counting): without the lock both count one free seat before either writes.
      jest.spyOn(members, "countCompanySeats").mockImplementation(async (...args: Parameters<typeof countCompanySeats>) => {
        calls += 1;
        const isFirst = calls === 1;
        const seats = await countCompanySeats(...args);
        if (!isFirst) markSecondCounted();
        if (isFirst) {
          markFirstCounted();
          await Promise.race([secondCounted, wait(RACE_HOLD_MS)]);
        }
        return seats;
      });

      const first = invites.acceptInvite(tokenA, inviteeA.id);
      await firstCounted;
      const second = invites.acceptInvite(tokenB, inviteeB.id);
      const actualOutcomes = await Promise.allSettled([first, second]);

      expect(actualOutcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "rejected"]);
      expect((actualOutcomes[1] as PromiseRejectedResult).reason).toBeInstanceOf(BadRequestException);
      expect((await countRows(inviteeA.id)) + (await countRows(inviteeB.id))).toBe(1);
      expect(await countSeats()).toBe(2);
    });
  });

  describe("AC3: a changed seatLimit applies to the next add", () => {
    beforeEach(async () => {
      await createMemberOf(workspaceA);
    });

    it("a newer contract (latest createdAt) with a higher limit lets the next add through", async () => {
      const company = await createCompanyWithContract(2, new Date("2026-01-01T00:00:00Z"));
      const inputInvitee = await createUser(prisma);
      const inputToken = await inviteTo(workspaceB.id, inputInvitee);
      await expect(invites.acceptInvite(inputToken, inputInvitee.id)).rejects.toThrow(/used all 2 seats/);
      await addContract(company.id, 3, new Date("2026-06-01T00:00:00Z"));

      await invites.acceptInvite(inputToken, inputInvitee.id);

      expect(await countRows(inputInvitee.id)).toBe(1);
    });

    it("a newer contract with a lower limit refuses the next add", async () => {
      const company = await createCompanyWithContract(5, new Date("2026-01-01T00:00:00Z"));
      await addContract(company.id, 2, new Date("2026-06-01T00:00:00Z"));
      const inputInvitee = await createUser(prisma);
      const inputToken = await inviteTo(workspaceB.id, inputInvitee);

      const actual = invites.acceptInvite(inputToken, inputInvitee.id);

      await expect(actual).rejects.toThrow(/used all 2 seats/);
      expect(await countRows(inputInvitee.id)).toBe(0);
    });

    it("the same contract's seatLimit raised in place lets the next add through", async () => {
      await createCompanyWithContract(2);
      const inputInvitee = await createUser(prisma);
      const inputToken = await inviteTo(workspaceB.id, inputInvitee);
      await expect(invites.acceptInvite(inputToken, inputInvitee.id)).rejects.toThrow(/used all 2 seats/);
      await prisma.companyContract.updateMany({ data: { seatLimit: 3 } });

      await invites.acceptInvite(inputToken, inputInvitee.id);

      expect(await countRows(inputInvitee.id)).toBe(1);
    });
  });

  describe("the seat count (D615)", () => {
    it("AC4: the owner plus one person who is a member of two company workspaces count as 2", async () => {
      await createMemberOf(workspaceA, workspaceB);

      expect(await countSeats()).toBe(2);
    });

    it("AC5: a member only in the owner's hidden default workspace is not counted", async () => {
      const defaultWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: owner.id, isDefault: true } });
      await createMemberOf(defaultWorkspace);

      expect(await countSeats()).toBe(1);
    });

    it("AC5: a member only in an archived company workspace is counted", async () => {
      const archived = await createOwnedWorkspace(owner.id, { status: "archived" });
      await createMemberOf(archived);

      expect(await countSeats()).toBe(2);
    });

    it("D610: a removed member is not counted", async () => {
      const removed = await createUser(prisma);
      await addMember(workspaceA.id, removed.id, "removed");

      expect(await countSeats()).toBe(1);
    });

    it("D610: a soft-deleted workspace's members are not counted", async () => {
      const deleted = await createOwnedWorkspace(owner.id, { deletedAt: new Date(), deletedById: owner.id });
      await createMemberOf(deleted);

      expect(await countSeats()).toBe(1);
    });

    it("D610: a member of another owner's workspace is not counted", async () => {
      const otherOwner = await createUser(prisma);
      const otherWorkspace = await createOwnedWorkspace(otherOwner.id);
      await createMemberOf(otherWorkspace);

      expect(await countSeats()).toBe(1);
    });
  });

  describe("an owner with collaboration but no company contract keeps the per-workspace limit", () => {
    /** Fills this workspace to ENTERPRISE_WORKSPACE_SEATS active member rows (the owner's row included). */
    const fillWorkspace = async (workspace: Workspace): Promise<void> => {
      const fillers = Array.from({ length: ENTERPRISE_WORKSPACE_SEATS - 1 }, (_, i) => ({ email: `filler-${i}-${randomBytes(3).toString("hex")}@test.local` }));
      await prisma.user.createMany({ data: fillers });
      const users = await prisma.user.findMany({ where: { email: { in: fillers.map((filler) => filler.email) } }, select: { id: true } });
      await prisma.workspaceMember.createMany({ data: users.map((user) => ({ workspaceId: workspace.id, userId: user.id, role: "member", status: "active" })) });
    };

    it.each([
      ["no company", async () => undefined],
      ["a company without a contract", async () => void (await createCompanyPool(prisma, owner.id, 0))],
    ])("%s: a full workspace refuses the next add, another workspace of the same owner accepts it", async (_label, arrangeCompany) => {
      await arrangeCompany();
      await fillWorkspace(workspaceA);
      const inputInvitee = await createUser(prisma);
      const tokenA = await inviteTo(workspaceA.id, inputInvitee);
      const tokenB = await inviteTo(workspaceB.id, inputInvitee);

      await expect(invites.acceptInvite(tokenA, inputInvitee.id)).rejects.toThrow(
        new BadRequestException(`Workspace has reached its seat limit (${ENTERPRISE_WORKSPACE_SEATS}). Upgrade your subscription to add more members.`),
      );
      await invites.acceptInvite(tokenB, inputInvitee.id);

      expect(await prisma.workspaceMember.count({ where: { userId: inputInvitee.id, workspaceId: workspaceA.id } })).toBe(0);
      expect(await prisma.workspaceMember.count({ where: { userId: inputInvitee.id, workspaceId: workspaceB.id } })).toBe(1);
    });
  });
});
