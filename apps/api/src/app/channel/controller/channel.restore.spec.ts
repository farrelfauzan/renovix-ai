import { NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ChannelController } from "./channel.controller";
import { ChannelRepository } from "../repository/channel.repository";
import { ChannelService } from "../service/channel.service";
import { ChannelChatService } from "../service/channel-chat.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { DocumentService } from "../../document/service/document.service";
import { AgentToolService } from "../../agent/service/agent-tool.service";
import { ProviderRouter } from "../../providers/provider-router";
import { ModelRegistryService } from "../../config/model-registry.service";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createUser } from "../../../../test/factories";
import { AgentRunPolicyService } from "../../agent/service/agent-run-policy.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { asSessionUser } from "../../../../test/as-session-user";
import { SOFT_DELETE_RETENTION_DAYS } from "../../../common/config/soft-delete-retention-days";

// RNX-126: GET /channels/deleted and POST /channels/:id/restore (session, the owner only, as DELETE /channels/:id).
// Real controller and ChannelService on the test database; the chat, upload and document collaborators are not used
// by these routes (their modules load ESM-only packages). `all` reads the rows as they are.
jest.mock("../service/channel-chat.service", () => ({ ChannelChatService: class {} }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../../agent/service/agent-tool.service", () => ({ AgentToolService: class {} }));

describe("RNX-126: the owner lists and restores deleted channels (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let all: PrismaService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [ChannelController],
      providers: [
        ChannelService,
        AgentRunPolicyService,
        WorkspaceQuotaService,
        { provide: ChannelChatService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: DocumentService, useValue: {} },
        { provide: AgentToolService, useValue: {} },
        { provide: ProviderRouter, useValue: {} },
        { provide: PlatformSettingsService, useValue: { getSetting: async () => null } },
        { provide: ModelRegistryService, useValue: {} },
      ],
    }));
    app = await createFastifyApp(moduleRef);
    all = PrismaService.create({});
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(async () => {
    await app?.close();
    await all?.$disconnect();
  });

  const call = (method: "GET" | "POST" | "DELETE", url: string, user: { id: string; email: string }) =>
    app.inject({ method, url, headers: asSessionUser(user) });
  const ids = async (url: string, user: { id: string; email: string }) =>
    (await call("GET", url, user)).json().map((row: { id: string }) => row.id);
  const channelRows = () => all.channel.findMany({ orderBy: { id: "asc" } });

  const setup = async () => {
    const alice = await createUser(prisma);
    const bob = await createUser(prisma);
    const agent = await createAgent(prisma, { userId: alice.id });
    const channel = await prisma.channel.create({ data: { userId: alice.id, name: "Alice channel" } });
    await prisma.channelAgent.create({ data: { channelId: channel.id, agentId: agent.id } });
    const room = await prisma.channelChatRoom.create({ data: { channelId: channel.id } });
    return { alice, bob, agent, channel, room };
  };

  it("RNX-126: the list gives id, name, deletedAt and purgeAt = deletedAt + 30 days, newest-deleted first", async () => {
    const { alice, channel } = await setup();
    const older = await prisma.channel.create({ data: { userId: alice.id, name: "Older" } });
    await all.channel.update({ where: { id: older.id }, data: { deletedAt: new Date("2099-11-01T00:00:00.000Z"), deletedById: alice.id } });
    await all.channel.update({ where: { id: channel.id }, data: { deletedAt: new Date("2099-11-07T15:45:00.000Z"), deletedById: alice.id } });

    const res = await call("GET", "/channels/deleted", alice);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { id: channel.id, name: "Alice channel", deletedAt: "2099-11-07T15:45:00.000Z", purgeAt: "2099-12-07T15:45:00.000Z" },
      { id: older.id, name: "Older", deletedAt: "2099-11-01T00:00:00.000Z", purgeAt: "2099-12-01T00:00:00.000Z" },
    ]);
  });

  it("RNX-126 AC1: after restore the channel is back in the list and the read with its agent link; its room stays", async () => {
    const { alice, agent, channel, room } = await setup();
    expect((await call("DELETE", `/channels/${channel.id}`, alice)).statusCode).toBe(204);

    const res = await call("POST", `/channels/${channel.id}/restore`, alice);

    expect([res.statusCode, res.json()]).toEqual([200, { id: channel.id, name: "Alice channel" }]);
    expect(await ids("/channels/deleted", alice)).toEqual([]);
    expect(await ids("/channels", alice)).toEqual([channel.id]);
    const read = await call("GET", `/channels/${channel.id}`, alice);
    expect(read.json().agents.map((a: { agentId: string }) => a.agentId)).toEqual([agent.id]);
    expect(await all.channelChatRoom.findMany({ where: { channelId: channel.id }, select: { id: true } })).toEqual([{ id: room.id }]);
  });

  it("RNX-126 AC2: another user's deleted channel is not listed and its restore answers 404; nothing changes", async () => {
    const { alice, bob, channel } = await setup();
    expect((await call("DELETE", `/channels/${channel.id}`, alice)).statusCode).toBe(204);
    const before = await channelRows();

    const listed = await ids("/channels/deleted", bob);
    const res = await call("POST", `/channels/${channel.id}/restore`, bob);

    expect(listed).toEqual([]);
    expect([res.statusCode, res.json().message]).toEqual([404, "Channel not found"]);
    expect(await channelRows()).toEqual(before);
  });

  it("RNX-126 AC3: restore on a live channel answers 404; nothing changes", async () => {
    const { alice, channel } = await setup();
    const before = await channelRows();

    const res = await call("POST", `/channels/${channel.id}/restore`, alice);

    expect([res.statusCode, res.json().message]).toEqual([404, "Channel not found"]);
    expect(await channelRows()).toEqual(before);
  });

  // RNX-393: deletedAt is seeded from the clock, not from purgeCutoff or withPurgeAt. A row is purged once its deletedAt
  // is at or before now minus the retention days (decision 23), so a minute either side of that is past or before it.
  const retentionMs = SOFT_DELETE_RETENTION_DAYS * 86_400_000;
  const pastPurgeDate = () => new Date(Date.now() - retentionMs - 60_000);
  const beforePurgeDate = () => new Date(Date.now() + 60_000 - retentionMs);

  describe("RNX-393: a deleted channel past its purge date", () => {
    it("AC1: the owner's restore answers 404 like a missing channel; it stays deleted", async () => {
      const { alice, channel } = await setup();
      const deletedAt = pastPurgeDate();
      await all.channel.update({ where: { id: channel.id }, data: { deletedAt, deletedById: alice.id } });

      const res = await call("POST", `/channels/${channel.id}/restore`, alice);

      expect([res.statusCode, res.json().message]).toEqual([404, "Channel not found"]);
      expect((await all.channel.findUniqueOrThrow({ where: { id: channel.id } })).deletedAt).toEqual(deletedAt);
    });

    it("AC2: the owner restores it one minute before its purge date", async () => {
      const { alice, channel } = await setup();
      await all.channel.update({ where: { id: channel.id }, data: { deletedAt: beforePurgeDate(), deletedById: alice.id } });

      const res = await call("POST", `/channels/${channel.id}/restore`, alice);

      expect(res.statusCode).toBe(200);
      expect((await all.channel.findUniqueOrThrow({ where: { id: channel.id } })).deletedAt).toBeNull();
    });

    it("AC3: the list leaves it out; the channel one minute before its purge date is listed with its purgeAt", async () => {
      const { alice, channel } = await setup();
      const within = await prisma.channel.create({ data: { userId: alice.id, name: "Within" } });
      const withinDeletedAt = beforePurgeDate();
      await all.channel.update({ where: { id: channel.id }, data: { deletedAt: pastPurgeDate(), deletedById: alice.id } });
      await all.channel.update({ where: { id: within.id }, data: { deletedAt: withinDeletedAt, deletedById: alice.id } });

      const res = await call("GET", "/channels/deleted", alice);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([
        { id: within.id, name: "Within", deletedAt: withinDeletedAt.toISOString(), purgeAt: new Date(withinDeletedAt.getTime() + retentionMs).toISOString() },
      ]);
    });
  });

  // RNX-397: the purge cutoff is strict (gt): a row deleted exactly at the cutoff is past it, so it is neither restored nor listed.
  describe("RNX-397: a row deleted exactly at the purge cutoff", () => {
    it("RNX-397: a row deleted exactly at the cutoff is not restored; it stays deleted", async () => {
      const { alice, channel } = await setup();
      const deletedAt = new Date(Date.now() - 3_600_000);
      await all.channel.update({ where: { id: channel.id }, data: { deletedAt, deletedById: alice.id } });

      const restoring = moduleRef
        .get(ChannelRepository, { strict: false })
        .restoreUserChannel(channel.id, alice.id, new Date(deletedAt.getTime()));

      await expect(restoring).rejects.toThrow(new NotFoundException("Channel not found"));
      expect((await all.channel.findUniqueOrThrow({ where: { id: channel.id } })).deletedAt).toEqual(deletedAt);
    });

    it("RNX-397: a row deleted exactly at the cutoff is not listed", async () => {
      const { alice, channel } = await setup();
      const deletedAt = new Date(Date.now() - 3_600_000);
      await all.channel.update({ where: { id: channel.id }, data: { deletedAt, deletedById: alice.id } });

      const listed = await moduleRef
        .get(ChannelRepository, { strict: false })
        .listDeletedUserChannels(alice.id, 10, new Date(deletedAt.getTime()));

      expect(listed.map((row) => row.id)).not.toContain(channel.id);
    });
  });
});
