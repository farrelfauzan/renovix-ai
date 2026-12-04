import { randomBytes } from "node:crypto";
import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { WorkspaceController } from "./workspace.controller";
import { WorkspaceInviteController } from "./workspace-invite.controller";
import { WorkspaceChannelController } from "./workspace-channel.controller";
import { WorkspaceService } from "../service/workspace.service";
import { WorkspaceMemberService } from "../service/workspace-member.service";
import { WorkspaceInviteService } from "../service/workspace-invite.service";
import { WorkspaceQuotaService } from "../service/workspace-quota.service";
import { WorkspaceKnowledgeService } from "../service/workspace-knowledge.service";
import { EmailJobService } from "../../email/service/email-job.service";
import { EmbeddingService } from "../../knowledge/service/embedding.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { PrismaService } from "../../prisma/prisma.service";
import { hashToken } from "../utils/hash-token";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { asSessionUser } from "../../../../test/as-session-user";

// RNX-135: the invite, member and workspace knowledge list paths whose queries moved into repositories, each pinned on
// the condition its query holds (workspace, user, email, status, active) before the move. Real controllers and services
// on the test database; the owner has a collaborating package (RX-113, RNX-76 B3); email is a recording fake.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
jest.mock("../../email/service/email-job.service", () => ({ EmailJobService: class {} }));
jest.mock("../../knowledge/service/embedding.service", () => ({ EmbeddingService: class {} }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));

const DAY_MS = 24 * 60 * 60 * 1000;

describe("RNX-135: invite, member and knowledge list paths keep their query conditions (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  const email = { enqueue: jest.fn(async () => undefined) };

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [WorkspaceController, WorkspaceInviteController, WorkspaceChannelController],
      providers: [
        WorkspaceService,
        WorkspaceMemberService,
        WorkspaceInviteService,
        WorkspaceQuotaService,
        WorkspaceKnowledgeService,
        { provide: EmailJobService, useValue: email },
        { provide: EmbeddingService, useValue: {} },
        { provide: S3Service, useValue: {} },
      ],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    email.enqueue.mockClear();
  });

  afterAll(() => app?.close());

  const auth = (user: { id: string; email: string }) => asSessionUser(user);

  /** A collaborating owner's workspace (on a channel) and a second workspace of the same owner, each with the owner row. */
  const setup = async () => {
    const owner = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true });
    const channel = await prisma.channel.create({ data: { userId: owner.id, name: "Team" } });
    const workspace = await createWorkspace(prisma, { ownerId: owner.id, channelId: channel.id });
    const otherWorkspace = await createWorkspace(prisma, { ownerId: owner.id });
    for (const workspaceId of [workspace.id, otherWorkspace.id]) {
      await prisma.workspaceMember.create({ data: { workspaceId, userId: owner.id, role: "owner", status: "active", joinedAt: new Date() } });
    }
    return { owner, channel, workspace, otherWorkspace };
  };

  /** An invite row written directly; returns it with its raw token. */
  const seedInvite = async (
    workspaceId: string,
    invitedById: string,
    inviteEmail: string,
    data: { status?: string; role?: string; expiresAt?: Date; createdAt?: Date } = {},
  ) => {
    const token = randomBytes(32).toString("hex");
    const invite = await prisma.workspaceInvite.create({
      data: {
        workspaceId,
        email: inviteEmail,
        emailNormalized: inviteEmail.toLowerCase(),
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + DAY_MS),
        invitedById,
        ...data,
      },
    });
    return { invite, token };
  };

  const inviteOf = (id: string) => prisma.workspaceInvite.findUniqueOrThrow({ where: { id } });

  const accept = (user: { id: string; email: string }, token: string) =>
    app.inject({ method: "POST", url: "/workspace-invites/accept", headers: auth(user), payload: { token } });

  describe("createInvite", () => {
    it("an active member of this workspace → 400, no invite, no email; an active member of another workspace is invited (201)", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const bob = await createUser(prisma);
      const carol = await createUser(prisma);
      await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: bob.id, role: "member", status: "active", joinedAt: new Date() } });
      await prisma.workspaceMember.create({ data: { workspaceId: otherWorkspace.id, userId: carol.id, role: "member", status: "active", joinedAt: new Date() } });

      const actualBob = await app.inject({ method: "POST", url: `/workspaces/${workspace.id}/invites`, headers: auth(owner), payload: { email: bob.email } });
      const bobInvites = await prisma.workspaceInvite.count({ where: { emailNormalized: bob.email } });
      const emailsAfterBob = email.enqueue.mock.calls.length;
      const actualCarol = await app.inject({ method: "POST", url: `/workspaces/${workspace.id}/invites`, headers: auth(owner), payload: { email: carol.email } });

      expect([actualBob.statusCode, actualBob.json().message]).toEqual([400, "User is already a member of this workspace"]);
      expect([bobInvites, emailsAfterBob]).toEqual([0, 0]);
      expect(actualCarol.statusCode).toBe(201);
    });

    it("the email's pending invite in this workspace is revoked; its pending invite in another workspace and its accepted one here stay", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const { invite: pendingHere } = await seedInvite(workspace.id, owner.id, "new@test.local");
      const { invite: pendingElsewhere } = await seedInvite(otherWorkspace.id, owner.id, "new@test.local");
      const { invite: acceptedHere } = await seedInvite(workspace.id, owner.id, "new@test.local", { status: "accepted" });

      const actualRes = await app.inject({ method: "POST", url: `/workspaces/${workspace.id}/invites`, headers: auth(owner), payload: { email: "New@Test.local" } });

      expect(actualRes.statusCode).toBe(201);
      expect([(await inviteOf(pendingHere.id)).status, (await inviteOf(pendingElsewhere.id)).status, (await inviteOf(acceptedHere.id)).status]).toEqual([
        "revoked",
        "pending",
        "accepted",
      ]);
      expect((await inviteOf(actualRes.json().id)).status).toBe("pending");
    });
  });

  describe("acceptInvite", () => {
    it("an unknown token → 404 Invite not found or invalid token", async () => {
      const invitee = await createUser(prisma);

      const actualRes = await accept(invitee, "not-a-token");

      expect([actualRes.statusCode, actualRes.json().message]).toEqual([404, "Invite not found or invalid token"]);
    });

    it("a revoked invite → 400 Invite is already revoked; no member row", async () => {
      const { owner, workspace } = await setup();
      const invitee = await createUser(prisma);
      const { token } = await seedInvite(workspace.id, owner.id, invitee.email, { status: "revoked" });

      const actualRes = await accept(invitee, token);

      expect([actualRes.statusCode, actualRes.json().message]).toEqual([400, "Invite is already revoked"]);
      expect(await prisma.workspaceMember.count({ where: { userId: invitee.id } })).toBe(0);
    });

    it("an expired pending invite → 400 Invite has expired; the invite becomes expired, no member row", async () => {
      const { owner, workspace } = await setup();
      const invitee = await createUser(prisma);
      const { invite, token } = await seedInvite(workspace.id, owner.id, invitee.email, { expiresAt: new Date(Date.now() - DAY_MS) });

      const actualRes = await accept(invitee, token);

      expect([actualRes.statusCode, actualRes.json().message]).toEqual([400, "Invite has expired"]);
      expect((await inviteOf(invite.id)).status).toBe("expired");
      expect(await prisma.workspaceMember.count({ where: { userId: invitee.id } })).toBe(0);
    });

    it("signed in with another email → 400; the invite stays pending, no member row", async () => {
      const { owner, workspace } = await setup();
      const invitee = await createUser(prisma);
      const someoneElse = await createUser(prisma);
      const { invite, token } = await seedInvite(workspace.id, owner.id, invitee.email);

      const actualRes = await accept(someoneElse, token);

      expect([actualRes.statusCode, actualRes.json().message]).toEqual([
        400,
        "This invite was sent to a different email address. Please sign in with the correct account.",
      ]);
      expect((await inviteOf(invite.id)).status).toBe("pending");
      expect(await prisma.workspaceMember.count({ where: { userId: someoneElse.id } })).toBe(0);
    });

    it("already an active member → 200 alreadyMember with the workspace's channel; the invite is accepted by them, the member row unchanged", async () => {
      const { owner, channel, workspace } = await setup();
      const invitee = await createUser(prisma);
      const memberRow = await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: invitee.id, role: "member", status: "active", joinedAt: new Date("2026-01-01T00:00:00Z") },
      });
      const { invite, token } = await seedInvite(workspace.id, owner.id, invitee.email);

      const actualRes = await accept(invitee, token);

      expect([actualRes.statusCode, actualRes.json()]).toEqual([200, { workspaceId: workspace.id, channelId: channel.id, alreadyMember: true }]);
      expect(await inviteOf(invite.id)).toMatchObject({ status: "accepted", acceptedById: invitee.id });
      expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: memberRow.id } })).toEqual(memberRow);
    });

    it("a removed member is reactivated with the invite's role and a new join time; the invite is accepted by them", async () => {
      const { owner, channel, workspace } = await setup();
      const invitee = await createUser(prisma);
      const oldJoinedAt = new Date("2026-01-01T00:00:00Z");
      const memberRow = await prisma.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: invitee.id, role: "viewer", status: "removed", joinedAt: oldJoinedAt },
      });
      const { invite, token } = await seedInvite(workspace.id, owner.id, invitee.email, { role: "member" });

      const actualRes = await accept(invitee, token);

      expect([actualRes.statusCode, actualRes.json()]).toEqual([200, { workspaceId: workspace.id, channelId: channel.id, alreadyMember: false }]);
      const actualMember = await prisma.workspaceMember.findUniqueOrThrow({ where: { id: memberRow.id } });
      expect([actualMember.status, actualMember.role, (actualMember.joinedAt as Date) > oldJoinedAt]).toEqual(["active", "member", true]);
      expect(await prisma.workspaceMember.count({ where: { userId: invitee.id } })).toBe(1);
      expect(await inviteOf(invite.id)).toMatchObject({ status: "accepted", acceptedById: invitee.id });
    });
  });

  describe("revokeInvite and resendInvite", () => {
    it("revoke: this workspace's pending invite → 200 revoked; another workspace's invite and a non-pending one → 404, unchanged", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const { invite: pendingHere } = await seedInvite(workspace.id, owner.id, "a@test.local");
      const { invite: pendingElsewhere } = await seedInvite(otherWorkspace.id, owner.id, "b@test.local");
      const { invite: acceptedHere } = await seedInvite(workspace.id, owner.id, "c@test.local", { status: "accepted" });
      const revoke = (inviteId: string) =>
        app.inject({ method: "POST", url: `/workspaces/${workspace.id}/invites/${inviteId}/revoke`, headers: auth(owner) });

      const actualHere = await revoke(pendingHere.id);
      const actualElsewhere = await revoke(pendingElsewhere.id);
      const actualAccepted = await revoke(acceptedHere.id);

      expect([actualHere.statusCode, actualHere.json().status]).toEqual([200, "revoked"]);
      expect([actualElsewhere.statusCode, actualElsewhere.json().message]).toEqual([404, "Pending invite not found"]);
      expect([actualAccepted.statusCode, actualAccepted.json().message]).toEqual([404, "Pending invite not found"]);
      expect([(await inviteOf(pendingHere.id)).status, (await inviteOf(pendingElsewhere.id)).status, (await inviteOf(acceptedHere.id)).status]).toEqual([
        "revoked",
        "pending",
        "accepted",
      ]);
    });

    // RNX-389: the revoke response is the safe invite shape (as create), never the whole row with its token hash.
    it.each([
      ["POST /workspaces/:id/invites/:inviteId/revoke", (c: { workspaceId: string; channelId: string }, inviteId: string) => `/workspaces/${c.workspaceId}/invites/${inviteId}/revoke`],
      ["POST /channels/:channelId/workspace/invites/:inviteId/revoke", (c: { workspaceId: string; channelId: string }, inviteId: string) => `/channels/${c.channelId}/workspace/invites/${inviteId}/revoke`],
    ])("revoke (%s) → 200 with exactly id, email, role, status and expiresAt; the revoked token is refused on accept", async (_route, urlOf) => {
      const { owner, channel, workspace } = await setup();
      const invitee = await createUser(prisma);
      const { invite, token } = await seedInvite(workspace.id, owner.id, invitee.email);

      const actualRes = await app.inject({ method: "POST", url: urlOf({ workspaceId: workspace.id, channelId: channel.id }, invite.id), headers: auth(owner) });
      const actualAccept = await accept(invitee, token);

      expect(actualRes.statusCode).toBe(200);
      expect(actualRes.json()).toEqual({ id: invite.id, email: invitee.email, role: invite.role, status: "revoked", expiresAt: invite.expiresAt.toISOString() });
      expect(actualRes.body).not.toContain(invite.tokenHash);
      expect([actualAccept.statusCode, actualAccept.json().message]).toEqual([400, "Invite is already revoked"]);
    });

    it("resend: an expired pending invite → 400, the token stays, no email; another workspace's invite → 404", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const { invite: expired } = await seedInvite(workspace.id, owner.id, "a@test.local", { expiresAt: new Date(Date.now() - DAY_MS) });
      const { invite: elsewhere } = await seedInvite(otherWorkspace.id, owner.id, "b@test.local");
      const resend = (inviteId: string) =>
        app.inject({ method: "POST", url: `/workspaces/${workspace.id}/invites/${inviteId}/resend`, headers: auth(owner) });

      const actualExpired = await resend(expired.id);
      const actualElsewhere = await resend(elsewhere.id);

      expect([actualExpired.statusCode, actualExpired.json().message]).toEqual([400, "Invite has expired. Create a new invite instead."]);
      expect([actualElsewhere.statusCode, actualElsewhere.json().message]).toEqual([404, "Pending invite not found"]);
      expect([(await inviteOf(expired.id)).tokenHash, (await inviteOf(elsewhere.id)).tokenHash]).toEqual([expired.tokenHash, elsewhere.tokenHash]);
      expect(email.enqueue).not.toHaveBeenCalled();
    });
  });

  it("resolveToken: the invite of this token → 200 with its workspace's name and avatar; an unknown token → 404", async () => {
    const { owner, workspace } = await setup();
    const { invite, token } = await seedInvite(workspace.id, owner.id, "a@test.local", { role: "viewer" });

    const actualRes = await app.inject({ method: "GET", url: `/workspace-invites/accept?token=${token}` });
    const actualUnknownRes = await app.inject({ method: "GET", url: "/workspace-invites/accept?token=not-a-token" });

    expect(actualRes.statusCode).toBe(200);
    expect(actualRes.json()).toEqual({
      workspaceName: workspace.name,
      workspaceAvatar: workspace.avatar,
      email: "a@test.local",
      role: "viewer",
      status: "pending",
      expiresAt: invite.expiresAt.toISOString(),
      expired: false,
    });
    expect([actualUnknownRes.statusCode, actualUnknownRes.json().message]).toEqual([404, "Invite not found"]);
  });

  it("listInvites: only this workspace's invites, newest first, with id, email, role, status, expiresAt and createdAt", async () => {
    const { owner, workspace, otherWorkspace } = await setup();
    const { invite: older } = await seedInvite(workspace.id, owner.id, "a@test.local", { createdAt: new Date("2026-01-01T00:00:00Z") });
    const { invite: newer } = await seedInvite(workspace.id, owner.id, "b@test.local", { status: "revoked", createdAt: new Date("2026-02-01T00:00:00Z") });
    await seedInvite(otherWorkspace.id, owner.id, "c@test.local");
    const shape = (invite: typeof older) => ({
      id: invite.id,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      expiresAt: invite.expiresAt.toISOString(),
      createdAt: invite.createdAt.toISOString(),
    });

    const actualRes = await app.inject({ method: "GET", url: `/workspaces/${workspace.id}/invites`, headers: auth(owner) });

    expect(actualRes.json()).toEqual([shape(newer), shape(older)]);
  });

  describe("members", () => {
    it("listMembers: only this workspace's active members, in join order, each with its user's id and email", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const [bob, carol, dave] = [await createUser(prisma), await createUser(prisma), await createUser(prisma)];
      await prisma.workspaceMember.updateMany({ where: { userId: owner.id }, data: { joinedAt: new Date("2026-01-01T00:00:00Z") } });
      const row = (workspaceId: string, userId: string, status: string, joinedAt: string) =>
        prisma.workspaceMember.create({ data: { workspaceId, userId, role: "member", status, joinedAt: new Date(joinedAt) } });
      await row(workspace.id, bob.id, "active", "2026-03-01T00:00:00Z");
      await row(workspace.id, carol.id, "active", "2026-02-01T00:00:00Z");
      await row(workspace.id, dave.id, "removed", "2026-01-15T00:00:00Z");
      await row(otherWorkspace.id, dave.id, "active", "2026-01-15T00:00:00Z");

      const actualRes = await app.inject({ method: "GET", url: `/workspaces/${workspace.id}/members`, headers: auth(owner) });

      expect(actualRes.json().map((m: { user: { id: string; email: string } }) => m.user)).toEqual(
        [owner, carol, bob].map((user) => ({ id: user.id, email: user.email })),
      );
    });

    it("removeMember: a member row of another workspace through this one → 404, unchanged", async () => {
      const { owner, workspace, otherWorkspace } = await setup();
      const bob = await createUser(prisma);
      const otherRow = await prisma.workspaceMember.create({
        data: { workspaceId: otherWorkspace.id, userId: bob.id, role: "member", status: "active", joinedAt: new Date() },
      });

      const actualRes = await app.inject({ method: "DELETE", url: `/workspaces/${workspace.id}/members/${otherRow.id}`, headers: auth(owner) });

      expect([actualRes.statusCode, actualRes.json().message]).toEqual([404, "Member not found"]);
      expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: otherRow.id } })).toEqual(otherRow);
    });
  });

  it("listKnowledgeBases: only this workspace's active bases, newest first", async () => {
    const { owner, channel, workspace, otherWorkspace } = await setup();
    const base = (workspaceId: string | null, name: string, active: boolean, createdAt: string) =>
      prisma.knowledgeBase.create({ data: { userId: owner.id, workspaceId, name, active, createdAt: new Date(createdAt) } });
    const older = await base(workspace.id, "older", true, "2026-01-01T00:00:00Z");
    const newer = await base(workspace.id, "newer", true, "2026-02-01T00:00:00Z");
    await base(workspace.id, "inactive", false, "2026-03-01T00:00:00Z");
    await base(otherWorkspace.id, "elsewhere", true, "2026-03-01T00:00:00Z");
    await base(null, "personal", true, "2026-03-01T00:00:00Z");

    const actualRes = await app.inject({ method: "GET", url: `/channels/${channel.id}/workspace/knowledge`, headers: auth(owner) });

    expect(actualRes.json().map((kb: { id: string }) => kb.id)).toEqual([newer.id, older.id]);
  });
});
