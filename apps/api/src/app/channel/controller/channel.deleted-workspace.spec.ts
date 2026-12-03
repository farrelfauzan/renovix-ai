import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ChannelController } from "./channel.controller";
import { ReminderController } from "../../reminder/controller/reminder.controller";
import { WorkspaceController } from "../../workspace/controller/workspace.controller";
import { ChannelService } from "../service/channel.service";
import { ChannelChatService } from "../service/channel-chat.service";
import { ReminderService } from "../../reminder/service/reminder.service";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { WorkspaceMemberService } from "../../workspace/service/workspace-member.service";
import { WorkspaceInviteService } from "../../workspace/service/workspace-invite.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { AgentRunPolicyService } from "../../agent/service/agent-run-policy.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { DocumentService } from "../../document/service/document.service";
import { ProviderRouter } from "../../providers/provider-router";
import { ModelRegistryService } from "../../config/model-registry.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyAdapter } from "../../../common/utils/create-fastify-adapter";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { asSessionUser } from "../../../../test/as-session-user";

// RNX-297: the channel of a deleted workspace answers 404 on every owner route by channel id, as the channel list
// already leaves it out (RNX-145). Routes: read, rename, delete (409 before), icon, add agent, remove agent, read and
// clear a room's messages, and create a reminder; nothing changes in the database and no icon file is stored (the icon
// route stored the file before it looked the channel up). The reminder update takes no channelId, so a
// reminder cannot be moved onto such a channel through the API; the update of a reminder that already sits on it is
// tested instead (it answered 404 before, through the reminder read). Control: with the workspace marker cleared the same
// routes work again (the restore endpoint is RNX-126's). The workspace is deleted through the real route (RNX-125).
// Real controllers, services and repositories on the test database, with multipart registered as in main.ts; S3 is a
// stub that records uploads, chat, provider routing and the model registry are unused stubs.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../service/channel-chat.service", () => ({ ChannelChatService: class {} }));

describe("RNX-297: the channel of a deleted workspace (Fastify, test database)", () => {
  const s3 = { upload: jest.fn(async () => undefined) };
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  /** A client with nothing on PrismaService's default filter map, to reach the deleted workspace row. */
  let all: PrismaService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [ChannelController, ReminderController, WorkspaceController],
      providers: [
        ChannelService,
        ReminderService,
        WorkspaceService,
        WorkspaceQuotaService,
        AgentRunPolicyService,
        { provide: WorkspaceMemberService, useValue: {} },
        { provide: WorkspaceInviteService, useValue: {} },
        { provide: ChannelChatService, useValue: {} },
        { provide: S3Service, useValue: s3 },
        { provide: DocumentService, useValue: {} },
        { provide: ProviderRouter, useValue: {} },
        { provide: ModelRegistryService, useValue: {} },
      ],
    }));
    app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
    await app.getHttpAdapter().getInstance().register(require("@fastify/multipart"));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    all = PrismaService.create({});
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    s3.upload.mockClear();
  });

  afterAll(async () => {
    await app?.close();
    await all?.$disconnect();
  });

  /**
   * A user with a channel that has a live workspace (they own it), agent A linked to the channel with one room message
   * and one reminder, and agent B not linked.
   */
  const seed = async () => {
    const user = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: user.id, collaborationEnabled: true });
    const a = await createAgent(prisma, { userId: user.id, name: "Agent A" });
    const b = await createAgent(prisma, { userId: user.id, name: "Agent B" });
    const channel = await prisma.channel.create({ data: { userId: user.id, name: "Team", icon: "icon-before" } });
    const workspace = await createWorkspace(prisma, { ownerId: user.id, channelId: channel.id });
    await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: user.id, role: "owner" } });
    const linkA = await prisma.channelAgent.create({ data: { channelId: channel.id, agentId: a.id } });
    const room = await prisma.channelChatRoom.create({ data: { channelId: channel.id, name: "general" } });
    const message = await prisma.channelMessage.create({ data: { chatRoomId: room.id, agentId: a.id, role: "user", content: "Earlier" } });
    const reminder = await prisma.reminder.create({
      data: {
        userId: user.id,
        agentId: a.id,
        channelId: channel.id,
        chatRoomId: room.id,
        prompt: "Prompt",
        cronExpression: "0 8 * * *",
        timezone: "UTC",
        nextRunAt: new Date(Date.now() + 60_000),
      },
    });
    return { user, a, b, channel, workspace, linkA, room, message, reminder, session: asSessionUser(user) };
  };

  /** The seed with its workspace deleted through DELETE /workspaces/:id (RNX-125). */
  const seedDeletedWorkspace = async () => {
    const s = await seed();
    const res = await app.inject({ method: "DELETE", url: `/workspaces/${s.workspace.id}`, headers: s.session });
    expect(res.statusCode).toBe(200);
    return s;
  };

  const clearWorkspaceMarker = (workspaceId: string) =>
    all.workspace.updateMany({ where: { id: workspaceId }, data: { deletedAt: null, deletedById: null } });

  /** The channel row as it is stored (a read through the default filter would hide nothing here: the channel is not deleted). */
  const channelRow = (id: string) => prisma.channel.findUniqueOrThrow({ where: { id } });

  const iconUpload = (channelId: string, session: { cookie: string }) => {
    const boundary = "rnx297boundary";
    const payload =
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="icon.png"\r\nContent-Type: image/png\r\n\r\nfake-png\r\n--${boundary}--\r\n`;
    return app.inject({
      method: "POST",
      url: `/channels/${channelId}/icon`,
      headers: { ...session, "content-type": `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  };

  const reminderPayload = (s: Awaited<ReturnType<typeof seed>>) => ({
    agentId: s.a.id,
    channelId: s.channel.id,
    chatRoomId: s.room.id,
    prompt: "Weekly report",
    cronExpression: "0 9 * * 1",
  });

  describe("RNX-297 AC1: every owner route by channel id answers 404 and changes nothing", () => {
    it("GET /channels/:id", async () => {
      const s = await seedDeletedWorkspace();

      const res = await app.inject({ method: "GET", url: `/channels/${s.channel.id}`, headers: s.session });

      expect(res.statusCode).toBe(404);
    });

    it("PATCH /channels/:id: the name stays", async () => {
      const s = await seedDeletedWorkspace();
      const before = await channelRow(s.channel.id);

      const res = await app.inject({ method: "PATCH", url: `/channels/${s.channel.id}`, headers: s.session, payload: { name: "Renamed" } });

      expect(res.statusCode).toBe(404);
      expect(await channelRow(s.channel.id)).toEqual(before);
    });

    it("DELETE /channels/:id: 404 (409 before), the channel row is not deleted", async () => {
      const s = await seedDeletedWorkspace();
      const before = await channelRow(s.channel.id);

      const res = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}`, headers: s.session });

      expect(res.statusCode).toBe(404);
      expect(await channelRow(s.channel.id)).toEqual(before);
    });

    it("POST /channels/:id/icon: the icon stays and no file is stored", async () => {
      const s = await seedDeletedWorkspace();
      const before = await channelRow(s.channel.id);

      const res = await iconUpload(s.channel.id, s.session);

      expect(res.statusCode).toBe(404);
      expect(await channelRow(s.channel.id)).toEqual(before);
      expect(s3.upload).not.toHaveBeenCalled();
    });

    it("POST /channels/:id/agents: no link row is added", async () => {
      const s = await seedDeletedWorkspace();

      const res = await app.inject({ method: "POST", url: `/channels/${s.channel.id}/agents`, headers: s.session, payload: { agentId: s.b.id } });

      expect(res.statusCode).toBe(404);
      expect(await prisma.channelAgent.findMany({ where: { channelId: s.channel.id } })).toEqual([s.linkA]);
    });

    it("DELETE /channels/:id/agents/:agentId: the link and its messages stay", async () => {
      const s = await seedDeletedWorkspace();

      const res = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}/agents/${s.a.id}`, headers: s.session });

      expect(res.statusCode).toBe(404);
      expect(await prisma.channelAgent.findUnique({ where: { id: s.linkA.id } })).toEqual(s.linkA);
      expect(await prisma.channelMessage.findMany({ where: { agentId: s.a.id } })).toEqual([s.message]);
    });

    it("GET /channels/:id/agents/:agentId/messages", async () => {
      const s = await seedDeletedWorkspace();

      const res = await app.inject({ method: "GET", url: `/channels/${s.channel.id}/agents/${s.a.id}/messages`, headers: s.session });

      expect(res.statusCode).toBe(404);
    });

    it("DELETE /channels/:id/agents/:agentId/messages: the messages stay", async () => {
      const s = await seedDeletedWorkspace();

      const res = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}/agents/${s.a.id}/messages`, headers: s.session });

      expect(res.statusCode).toBe(404);
      expect(await prisma.channelMessage.findMany({ where: { agentId: s.a.id } })).toEqual([s.message]);
    });
  });

  describe("RNX-297 AC2: reminders on the channel", () => {
    it("POST /reminders with this channel: 404, no reminder row is written", async () => {
      const s = await seedDeletedWorkspace();
      const before = await prisma.reminder.count();

      const res = await app.inject({ method: "POST", url: "/reminders", headers: s.session, payload: reminderPayload(s) });

      expect(res.statusCode).toBe(404);
      expect(await prisma.reminder.count()).toBe(before);
    });

    // UpdateReminderSchema has no channelId, so a reminder cannot be moved onto this channel through the API; this
    // covers the update of a reminder that already sits on it (404 before this ticket too, through the reminder read).
    it("PATCH /reminders/:id of a reminder already on this channel: 404, the row is unchanged", async () => {
      const s = await seedDeletedWorkspace();
      const before = await prisma.reminder.findUniqueOrThrow({ where: { id: s.reminder.id } });

      const res = await app.inject({ method: "PATCH", url: `/reminders/${s.reminder.id}`, headers: s.session, payload: { prompt: "Changed" } });

      expect(res.statusCode).toBe(404);
      expect(await prisma.reminder.findUniqueOrThrow({ where: { id: s.reminder.id } })).toEqual(before);
    });
  });

  describe("RNX-297 AC3 (control): with the workspace marker cleared the same routes work again", () => {
    it("read, rename, icon, add agent, remove agent, messages and reminder create", async () => {
      const s = await seedDeletedWorkspace();
      await clearWorkspaceMarker(s.workspace.id);

      const read = await app.inject({ method: "GET", url: `/channels/${s.channel.id}`, headers: s.session });
      const rename = await app.inject({ method: "PATCH", url: `/channels/${s.channel.id}`, headers: s.session, payload: { name: "Renamed" } });
      const icon = await iconUpload(s.channel.id, s.session);
      const add = await app.inject({ method: "POST", url: `/channels/${s.channel.id}/agents`, headers: s.session, payload: { agentId: s.b.id } });
      const messages = await app.inject({ method: "GET", url: `/channels/${s.channel.id}/agents/${s.a.id}/messages`, headers: s.session });
      const reminder = await app.inject({ method: "POST", url: "/reminders", headers: s.session, payload: reminderPayload(s) });
      const clear = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}/agents/${s.a.id}/messages`, headers: s.session });
      const remove = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}/agents/${s.a.id}`, headers: s.session });

      expect([read, rename, icon, add, messages, reminder, clear, remove].map((res) => res.statusCode)).toEqual([200, 200, 200, 201, 200, 201, 204, 204]);
      expect(await channelRow(s.channel.id)).toMatchObject({ name: "Renamed", icon: expect.stringContaining("channels/") });
      expect(await prisma.channelAgent.findMany({ where: { channelId: s.channel.id }, select: { agentId: true } })).toEqual([{ agentId: s.b.id }]);
      expect(await prisma.channelMessage.count({ where: { agentId: s.a.id } })).toBe(0);
      expect(await prisma.reminder.count({ where: { channelId: s.channel.id } })).toBe(2);
      expect(s3.upload).toHaveBeenCalledTimes(1);
    });

    it("PATCH /reminders/:id works again", async () => {
      const s = await seedDeletedWorkspace();
      await clearWorkspaceMarker(s.workspace.id);

      const res = await app.inject({ method: "PATCH", url: `/reminders/${s.reminder.id}`, headers: s.session, payload: { prompt: "Changed" } });

      expect(res.statusCode).toBe(200);
      expect(await prisma.reminder.findUniqueOrThrow({ where: { id: s.reminder.id } })).toMatchObject({ prompt: "Changed" });
    });

  });

  describe("RNX-297: the icon route looks the channel up before it stores the file", () => {
    it("POST /channels/:id/icon by another user: 404, no file is stored, the icon stays", async () => {
      const s = await seed();
      const other = await createUser(prisma);
      const before = await channelRow(s.channel.id);

      const res = await iconUpload(s.channel.id, asSessionUser(other));

      expect(res.statusCode).toBe(404);
      expect(s3.upload).not.toHaveBeenCalled();
      expect(await channelRow(s.channel.id)).toEqual(before);
    });
  });

  describe("RNX-297 AC4: a channel without a workspace or with a live one", () => {
    it("DELETE of a channel without a workspace, and GET and DELETE of a channel with a live workspace, behave as before", async () => {
      const s = await seed();
      const plain = await prisma.channel.create({ data: { userId: s.user.id, name: "Plain" } });

      const withWorkspace = await app.inject({ method: "GET", url: `/channels/${s.channel.id}`, headers: s.session });
      const deleteWithWorkspace = await app.inject({ method: "DELETE", url: `/channels/${s.channel.id}`, headers: s.session });
      const deletePlain = await app.inject({ method: "DELETE", url: `/channels/${plain.id}`, headers: s.session });

      expect([withWorkspace.statusCode, deleteWithWorkspace.statusCode, deletePlain.statusCode]).toEqual([200, 409, 204]);
    });
  });
});
