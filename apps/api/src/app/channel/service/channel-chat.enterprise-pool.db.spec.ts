import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { ChannelChatService } from "./channel-chat.service";
import { ChannelService } from "./channel.service";
import { KnowledgeService } from "../../knowledge/service/knowledge.service";
import { WorkspaceKnowledgeService } from "../../workspace/service/workspace-knowledge.service";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { AgentToolService } from "../../agent/service/agent-tool.service";
import { AgentMemoryService } from "../../agent/service/agent-memory.service";
import { AgentRunMeterService } from "../../agent/service/agent-run-meter.service";
import { AgentRunPolicyService } from "../../agent/service/agent-run-policy.service";
import { AgentLinkService } from "../../agent/service/agent-link.service";
import { UsageService } from "../../usage/service/usage.service";
import { GuardrailService } from "../../guardrail/service/guardrail.service";
import { ModelRegistryService } from "../../config/model-registry.service";
import { CreditService } from "../../billing/service/credit.service";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { ProvidersModule } from "../../providers/providers.module";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createAgent, createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { FakeProviderAdapter, withFakeProvider } from "../../../../test/fake-provider";
import { createResolvableModel } from "../../../../test/provider-model";
import { fundPaidWallet } from "../../../../test/credit-funding";
import { createCompanyPool } from "../../../../test/company-pool";

// RNX-31 (31a): the Enterprise pool on a company workspace's room (the workspace's channel). The owner's channel chat
// in the room is metered in the room's workspace, so it spends the company pool; a member of another company is
// refused at the room (403 on the room's workspace routes, 404 on its chat) and the pool's balance and holds stay as
// they were. Real ChannelChatService, ChannelService, WorkspaceService, run policy, CreditPayerService, meter and
// CreditService on the test database; fake provider. These collaborators load ESM-only packages and are stubbed.
jest.mock("../../knowledge/service/knowledge.service", () => ({ KnowledgeService: class {} }));
jest.mock("../../agent/service/agent-tool.service", () => ({ AgentToolService: class {} }));
jest.mock("../../guardrail/service/guardrail.service", () => ({ GuardrailService: class {} }));

describe("RNX-31: the company pool on a company workspace's room (test database, fake provider)", () => {
  const fake = new FakeProviderAdapter();
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: ChannelChatService;
  let channels: ChannelService;
  let workspaces: WorkspaceService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule(
      {
        imports: [ProvidersModule],
        providers: [
          ChannelChatService,
          { provide: KnowledgeService, useValue: {} },
          { provide: WorkspaceKnowledgeService, useValue: {} },
          ChannelService,
          WorkspaceService,
          AgentRunPolicyService,
          AgentLinkService,
          AgentMemoryService,
          WorkspaceQuotaService,
          AgentRunMeterService,
          CreditService,
          PlatformSettingsService,
          ModelRegistryService,
          UsageService,
          {
            provide: AgentToolService,
            useValue: { buildToolSchemasWithMcp: async () => [], cleanupMcpConnections: async () => undefined },
          },
          {
            provide: GuardrailService,
            useValue: {
              checkInput: async () => ({ blocked: false }),
              checkOutput: async (content: string) => ({ blocked: false, content }),
            },
          },
        ],
      },
      (b) => withFakeProvider(b, fake),
    ));
    service = moduleRef.get(ChannelChatService);
    channels = moduleRef.get(ChannelService);
    workspaces = moduleRef.get(WorkspaceService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fake.requests.length = 0;
    await createResolvableModel(prisma, { slug: "test-model", modelName: "test-model", maxTokens: 8192 });
    await prisma.tierRate.create({
      data: { tier: "standard", inputCreditsPerToken: 1, cachedCreditsPerToken: 1, outputCreditsPerToken: 1 },
    });
    await moduleRef.get(ModelRegistryService).refresh();
  });

  afterAll(() => moduleRef?.close());

  /** A subscribed user with 1 credit of their own (collaboration on when asked). */
  const newUser = async (collaborationEnabled = false) => {
    const user = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: user.id, collaborationEnabled });
    await fundPaidWallet(prisma, user.id, "1");
    return user;
  };

  /**
   * An Enterprise owner with a company whose pool holds 1 credit, the owner's channel (the room) with its workspace and
   * the owner member row, and an active workspace agent added to the room.
   */
  const seedCompanyRoom = async () => {
    const owner = await newUser(true);
    const company = await createCompanyPool(prisma, owner.id, "1");
    const channel = await prisma.channel.create({ data: { userId: owner.id, name: "Company room" } });
    const workspace = await createWorkspace(prisma, { ownerId: owner.id, channelId: channel.id });
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active", joinedAt: new Date() },
    });
    const agent = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, status: "active" });
    await channels.addAgent(owner.id, channel.id, agent.id);
    return { owner, company, channel, workspace, agent };
  };

  const poolOf = (companyId: string) =>
    prisma.creditAccount.findUniqueOrThrow({ where: { companyId_wallet: { companyId, wallet: "paid" } } });

  it("the owner's channel chat in the company workspace's room spends the pool, with the owner on the ledger entry", async () => {
    const { owner, company, channel, agent } = await seedCompanyRoom();
    fake.enqueue({ content: "room answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await service.assertRunCanStart(owner.id, channel.id, agent.id, "Hi");
    const result = await service.chat(owner.id, channel.id, agent.id, "Hi");

    expect(result.content).toBe("room answer");
    const reservations = await prisma.creditReservation.findMany({ include: { account: true } });
    expect(reservations.map((r) => [r.account.companyId, r.status])).toEqual([[company.id, "settled"]]);
    const entries = await prisma.creditLedgerEntry.findMany({ where: { type: "usage" }, include: { account: true } });
    expect(entries.map((e) => [e.account.companyId, e.memberUserId])).toEqual([[company.id, owner.id]]);
    expect((await poolOf(company.id)).balance.toFixed(6)).toBe("0.999890");
  });

  it("AC2 (a): a member of another company is refused at this company's room (403 on its workspace, 404 on its chat); the pool's balance and holds are unchanged", async () => {
    const { company, channel, agent } = await seedCompanyRoom();
    const other = await seedCompanyRoom();
    const otherMember = await newUser();
    await prisma.workspaceMember.create({
      data: { workspaceId: other.workspace.id, userId: otherMember.id, role: "member", status: "active", joinedAt: new Date() },
    });

    await expect(workspaces.resolveChannelWorkspace(channel.id, otherMember.id)).rejects.toThrow(
      new ForbiddenException("You do not have access to this server"),
    );
    await expect(service.assertRunCanStart(otherMember.id, channel.id, agent.id, "Hi")).rejects.toThrow(
      new NotFoundException("Channel not found"),
    );
    await expect(service.chat(otherMember.id, channel.id, agent.id, "Hi")).rejects.toThrow(new NotFoundException("Channel not found"));

    expect(fake.requests).toHaveLength(0);
    expect(await prisma.creditReservation.count()).toBe(0);
    const pool = await poolOf(company.id);
    expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
  });
});
