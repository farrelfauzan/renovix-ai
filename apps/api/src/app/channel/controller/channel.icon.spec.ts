import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { ChannelController } from "./channel.controller";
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
import { createUser } from "../../../../test/factories";
import { AgentRunPolicyService } from "../../agent/service/agent-run-policy.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { asSessionUser } from "../../../../test/as-session-user";

// RNX-396: a channel icon is only empty, a short text (an emoji), or a key under the caller's own channels/<userId>/.
// Same set-up as channel.ownership.spec.ts: the chat, upload and document collaborators are not used by these routes.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
jest.mock("../service/channel-chat.service", () => ({ ChannelChatService: class {} }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../../agent/service/agent-tool.service", () => ({ AgentToolService: class {} }));

type User = { id: string; email: string };
type IconCase = readonly [string, (owner: User, other: User) => string];

describe("RNX-396: channel icon forms on create and update (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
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
        { provide: PlatformSettingsService, useValue: { getSetting: async () => null } },
        { provide: ProviderRouter, useValue: {} }, { provide: ModelRegistryService, useValue: {} },
      ],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => app?.close());

  const createChannel = (user: User, payload: Record<string, unknown>) =>
    app.inject({ method: "POST", url: "/channels", headers: asSessionUser(user), payload });

  const updateChannel = (user: User, channelId: string, payload: Record<string, unknown>) =>
    app.inject({ method: "PATCH", url: `/channels/${channelId}`, headers: asSessionUser(user), payload });

  const seedOwnerWithChannel = async () => {
    const owner = await createUser(prisma);
    const other = await createUser(prisma);
    const channel = await prisma.channel.create({ data: { userId: owner.id, name: "Mine", icon: "🙂" } });
    return { owner, other, channel };
  };

  const allowedIcons: IconCase[] = [
    ["an empty icon", () => ""],
    ["an emoji", () => "🚀"],
    ["the caller's own upload key with an upper-case extension", (owner) => `channels/${owner.id}/icons/1764900000000.JPG`],
    ["the caller's own per-channel key", (owner) => `channels/${owner.id}/00000000-0000-4000-8000-000000000000/1764900000000.jfif`],
  ];

  const refusedIcons: IconCase[] = [
    ["another user's key", (_owner, other) => `channels/${other.id}/icons/1764900000000.png`],
    ["an http URL", () => "http://tracker.example/p.gif"],
    ["an https URL", () => "https://tracker.example/p.gif"],
    ["a data: URI", () => "data:image/png;base64,iVBORw0KGgo="],
    ["a data: URI with no slash", () => "data:,x"],
    ["a key with ..", (owner, other) => `channels/${owner.id}/../${other.id}/icons/1.png`],
    ["a key outside channels/", (owner) => `avatars/${owner.id}/1.png`],
    ["text longer than the limit", () => "a".repeat(33)],
  ];

  describe("AC1: the allowed forms are stored as today", () => {
    it.each(allowedIcons)("create with %s stores it", async (_label, iconFor) => {
      const { owner, other } = await seedOwnerWithChannel();
      const icon = iconFor(owner, other);

      const res = await createChannel(owner, { name: "New", icon });

      expect(res.statusCode).toBe(201);
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: res.json().id } })).icon).toBe(icon);
    });

    it.each(allowedIcons)("update with %s stores it", async (_label, iconFor) => {
      const { owner, other, channel } = await seedOwnerWithChannel();
      const icon = iconFor(owner, other);

      const res = await updateChannel(owner, channel.id, { icon });

      expect(res.statusCode).toBe(200);
      expect((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).icon).toBe(icon);
    });
  });

  describe("AC2, AC3: any other icon is a 400 in the invalid-body shape and nothing is stored", () => {
    it.each(refusedIcons)("create with %s is 400 and creates no channel", async (_label, iconFor) => {
      const { owner, other } = await seedOwnerWithChannel();

      const res = await createChannel(owner, { name: "New", icon: iconFor(owner, other) });

      expect(res.statusCode).toBe(400);
      expect(res.json().error).toEqual(expect.objectContaining({ message: "Invalid request body", type: "invalid_request_error" }));
      expect(res.json().error.details.icon).toHaveLength(1);
      expect(await prisma.channel.count({ where: { userId: owner.id } })).toBe(1);
    });

    it.each(refusedIcons)("update with %s is 400 and keeps the stored icon", async (_label, iconFor) => {
      const { owner, other, channel } = await seedOwnerWithChannel();

      const res = await updateChannel(owner, channel.id, { name: "Renamed", icon: iconFor(owner, other) });

      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.icon).toHaveLength(1);
      const stored = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } });
      expect([stored.icon, stored.name]).toEqual(["🙂", "Mine"]);
    });
  });

  describe("AC4: the chat app's own payloads still work", () => {
    it("create-server-dialog with an emoji picked (name, color, emoji.native)", async () => {
      const { owner } = await seedOwnerWithChannel();

      const res = await createChannel(owner, { name: "My server", color: "#6366f1", icon: "🎮" });

      expect([res.statusCode, res.json().icon]).toEqual([201, "🎮"]);
    });

    it("create-server-dialog with no icon picked (the form's empty default)", async () => {
      const { owner } = await seedOwnerWithChannel();

      const res = await createChannel(owner, { name: "My server", color: "#6366f1", icon: "" });

      expect([res.statusCode, res.json().icon]).toEqual([201, ""]);
    });

    it("create-server-dialog with an uploaded image (the key POST /channels/upload-icon returns)", async () => {
      const { owner } = await seedOwnerWithChannel();
      const uploadedKey = `channels/${owner.id}/icons/1764900000000.png`;

      const res = await createChannel(owner, { name: "My server", color: "#6366f1", icon: uploadedKey });

      expect([res.statusCode, res.json().icon]).toEqual([201, uploadedKey]);
    });

    it("workspace-settings sets the uploaded image (:100) and then removes it (:116)", async () => {
      const { owner, channel } = await seedOwnerWithChannel();
      const uploadedKey = `channels/${owner.id}/${channel.id}/1764900000000.webp`;

      const set = await updateChannel(owner, channel.id, { icon: uploadedKey });
      const removed = await updateChannel(owner, channel.id, { icon: "" });

      expect([set.statusCode, set.json().icon, removed.statusCode, removed.json().icon]).toEqual([200, uploadedKey, 200, ""]);
    });
  });
});
