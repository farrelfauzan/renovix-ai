import { randomBytes } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { WorkspaceInviteService } from "./workspace-invite.service";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { WorkspaceInviteRepository } from "../repository/workspace-invite.repository";
import { EmailJobService } from "../../email/service/email-job.service";
import { PrismaService } from "../../prisma/prisma.service";
import { hashToken } from "../utils/hash-token";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";

// RNX-135: accepting an invite writes the membership (a new row, or the reactivation of a removed one) and then marks the
// invite accepted, in one transaction (TransactionService.run). A failure of the second write (the invite update, which
// runs and then throws here) rolls the first one back: no member row is added, a removed row stays as it was, and the
// invite stays pending. Test database; email is a stub.
jest.mock("../../email/service/email-job.service", () => ({ EmailJobService: class {} }));

describe("RNX-135: WorkspaceInviteService.acceptInvite writes the membership and the invite in one transaction (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: WorkspaceInviteService;
  let invites: WorkspaceInviteRepository;
  const plantedError = new Error("rnx135 planted failure of the invite update");

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      providers: [WorkspaceInviteService, WorkspaceQuotaService, { provide: EmailJobService, useValue: { enqueue: async () => undefined } }],
    }));
    service = moduleRef.get(WorkspaceInviteService);
    invites = moduleRef.get(WorkspaceInviteRepository);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    const updateInvite = invites.updateInvite.bind(invites);
    // the real update runs (in the transaction it is given), then the step fails
    const failAfterUpdate = async (...args: Parameters<WorkspaceInviteRepository["updateInvite"]>) => {
      await updateInvite(...args);
      throw plantedError;
    };
    jest.spyOn(invites, "updateInvite").mockImplementation(failAfterUpdate as unknown as WorkspaceInviteRepository["updateInvite"]);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  /** A collaborating owner's workspace and a pending invite in it for a new user. */
  const seed = async () => {
    const owner = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true });
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active", joinedAt: new Date() } });
    const invitee = await createUser(prisma);
    const token = randomBytes(32).toString("hex");
    const invite = await prisma.workspaceInvite.create({
      data: {
        workspaceId: workspace.id,
        email: invitee.email,
        emailNormalized: invitee.email,
        tokenHash: hashToken(token),
        role: "member",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        invitedById: owner.id,
      },
    });
    return { workspace, invitee, invite, token };
  };

  it("a new member: the invite update fails → the member row is not added and the invite stays pending", async () => {
    const { workspace, invitee, invite, token } = await seed();

    await expect(service.acceptInvite(token, invitee.id)).rejects.toBe(plantedError);

    expect(invites.updateInvite).toHaveBeenCalledTimes(1);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: workspace.id, userId: invitee.id } })).toBe(0);
    expect(await prisma.workspaceInvite.findUniqueOrThrow({ where: { id: invite.id } })).toEqual(invite);
  });

  it("a removed member: the invite update fails → the member row stays removed with its role and join time, the invite stays pending", async () => {
    const { workspace, invitee, invite, token } = await seed();
    const removedRow = await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: invitee.id, role: "viewer", status: "removed", joinedAt: new Date("2026-01-01T00:00:00Z") },
    });

    await expect(service.acceptInvite(token, invitee.id)).rejects.toBe(plantedError);

    expect(invites.updateInvite).toHaveBeenCalledTimes(1);
    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: removedRow.id } })).toEqual(removedRow);
    expect(await prisma.workspaceInvite.findUniqueOrThrow({ where: { id: invite.id } })).toEqual(invite);
  });

  it("control: without the planted failure the same accept adds the member and accepts the invite", async () => {
    jest.restoreAllMocks();
    const { workspace, invitee, invite, token } = await seed();

    const actualResult = await service.acceptInvite(token, invitee.id);

    expect(actualResult).toEqual({ workspaceId: workspace.id, channelId: null, alreadyMember: false });
    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: invitee.id } } })).toMatchObject({
      role: "member",
      status: "active",
    });
    expect(await prisma.workspaceInvite.findUniqueOrThrow({ where: { id: invite.id } })).toMatchObject({ status: "accepted", acceptedById: invitee.id });
  });
});
