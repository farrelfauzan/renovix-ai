import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { AgentController } from "./agent.controller";
import { AgentService } from "../service/agent.service";
import { EntitlementService } from "../../offers/service/entitlement.service";
import { AgentRunPolicyService } from "../service/agent-run-policy.service";
import { ProviderRouter } from "../../providers/provider-router";
import { ModelRegistryService } from "../../config/model-registry.service";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createPackageSnapshot, createUser } from "../../../../test/factories";
import { asSessionUser } from "../../../../test/as-session-user";

// RNX-430 AC2: while WHATSAPP_ENABLED is off (unset, as in production) deploying or updating a WhatsApp channel is
// refused with 403 and nothing is stored or changed; web and api channels are unaffected. The user's package allows
// every channel type, so the refusal is the switch, not the package. Made-up secrets only.
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));

const UNAVAILABLE = "WhatsApp channels are not available yet.";
const WHATSAPP_CONFIG = { phoneNumber: "628111000111", webhookSecret: "made-up-secret" };

describe("RNX-430: WhatsApp channels are refused while WhatsApp is off (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [AgentController],
      providers: [AgentService, EntitlementService, AgentRunPolicyService, WorkspaceService, WorkspaceQuotaService, { provide: ProviderRouter, useValue: {} }, { provide: ModelRegistryService, useValue: {} }],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(async () => {
    delete process.env.WHATSAPP_ENABLED;
    await resetDatabase(prisma);
  });

  afterAll(() => {
    delete process.env.WHATSAPP_ENABLED;
    return app?.close();
  });

  const setup = async () => {
    const user = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: user.id, allowedChannels: ["web", "api", "whatsapp"] });
    const agent = await createAgent(prisma, { userId: user.id });
    return { agent, headers: asSessionUser(user) };
  };

  describe("POST /agents/:id/channels", () => {
    it("whatsapp: 403 with a readable message, no channel stored", async () => {
      const { agent, headers } = await setup();

      const actual = await app.inject({ method: "POST", url: `/agents/${agent.id}/channels`, headers, payload: { channelType: "whatsapp", config: WHATSAPP_CONFIG } });

      expect(actual.statusCode).toBe(403);
      expect(actual.body).toContain(UNAVAILABLE);
      expect(await prisma.agentChannel.count()).toBe(0);
    });

    it("whatsapp with WHATSAPP_ENABLED=\"false\": 403, no channel stored", async () => {
      process.env.WHATSAPP_ENABLED = "false";
      const { agent, headers } = await setup();

      const actual = await app.inject({ method: "POST", url: `/agents/${agent.id}/channels`, headers, payload: { channelType: "whatsapp", config: WHATSAPP_CONFIG } });

      expect(actual.statusCode).toBe(403);
      expect(await prisma.agentChannel.count()).toBe(0);
    });

    it("control: whatsapp with WHATSAPP_ENABLED=\"true\" is stored (201)", async () => {
      process.env.WHATSAPP_ENABLED = "true";
      const { agent, headers } = await setup();

      const actual = await app.inject({ method: "POST", url: `/agents/${agent.id}/channels`, headers, payload: { channelType: "whatsapp", config: WHATSAPP_CONFIG } });

      expect(actual.statusCode).toBe(201);
      expect(await prisma.agentChannel.count({ where: { agentId: agent.id, channelType: "whatsapp" } })).toBe(1);
    });

    it.each(["web", "api"])("%s is still stored while WhatsApp is off (201)", async (channelType) => {
      const { agent, headers } = await setup();

      const actual = await app.inject({ method: "POST", url: `/agents/${agent.id}/channels`, headers, payload: { channelType } });

      expect(actual.statusCode).toBe(201);
      expect(await prisma.agentChannel.count({ where: { agentId: agent.id, channelType } })).toBe(1);
    });
  });

  describe("PATCH /agents/:id/channels/:channelId", () => {
    it("an existing whatsapp channel: 403 with a readable message, its config unchanged", async () => {
      const { agent, headers } = await setup();
      const channel = await prisma.agentChannel.create({ data: { agentId: agent.id, channelType: "whatsapp", config: WHATSAPP_CONFIG } });

      const actual = await app.inject({
        method: "PATCH",
        url: `/agents/${agent.id}/channels/${channel.id}`,
        headers,
        payload: { phoneNumber: "628111000999", webhookSecret: "another-made-up-secret" },
      });

      expect(actual.statusCode).toBe(403);
      expect(actual.body).toContain(UNAVAILABLE);
      expect((await prisma.agentChannel.findUniqueOrThrow({ where: { id: channel.id } })).config).toEqual(WHATSAPP_CONFIG);
    });

    it("a web channel is still updated while WhatsApp is off (200)", async () => {
      const { agent, headers } = await setup();
      const channel = await prisma.agentChannel.create({ data: { agentId: agent.id, channelType: "web", config: {} } });

      const actual = await app.inject({ method: "PATCH", url: `/agents/${agent.id}/channels/${channel.id}`, headers, payload: { theme: "dark" } });

      expect(actual.statusCode).toBe(200);
      expect((await prisma.agentChannel.findUniqueOrThrow({ where: { id: channel.id } })).config).toEqual({ theme: "dark" });
    });
  });
});
