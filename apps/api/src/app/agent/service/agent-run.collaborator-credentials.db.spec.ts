import { TestingModule } from "@nestjs/testing";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentRunService } from "./agent-run.service";
import { AgentRunPolicyService } from "./agent-run-policy.service";
import { AgentRunMeterService } from "./agent-run-meter.service";
import { AgentToolService } from "./agent-tool.service";
import { AgentMemoryService } from "./agent-memory.service";
import { AgentLinkService } from "./agent-link.service";
import { McpClientService } from "../../mcp/service/mcp-client.service";
import { McpService } from "../../mcp/service/mcp.service";
import { McpRegistryService } from "../../mcp/service/mcp-registry.service";
import { McpUserService } from "../../mcp/service/mcp-user.service";
import { WebSearchService } from "../../mcp/service/web-search.service";
import { DocumentService } from "../../document/service/document.service";
import { KnowledgeService } from "../../knowledge/service/knowledge.service";
import { WorkspaceKnowledgeService } from "../../workspace/service/workspace-knowledge.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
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
import { setPeerRunLimits } from "../../../../test/peer-run-limits";

// RNX-119 (D257) AC6: in a collaborator's run of a workspace agent, the MCP tools resolve from the collaborator's own
// account only; the workspace owner's MCP credential is never read. Real AgentRunService, run policy, AgentToolService,
// McpService and McpClientService on the test database, fake LLM provider. The credential lookup
// (McpUserService.getUserConnectedProviders) is a spy over each user's connected providers; a "connected" provider is
// the local stub stdio server (apps/api/test/mcp-stub-server.mjs), which records whose server answered. No network.
// The modules mocked below load ESM-only packages.
jest.mock("../../mcp/service/mcp-user.service", () => ({ McpUserService: class {} }));
jest.mock("../../mcp/service/web-search.service", () => ({ WebSearchService: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../../knowledge/service/knowledge.service", () => ({ KnowledgeService: class {} }));
jest.mock("../../guardrail/service/guardrail.service", () => ({ GuardrailService: class {} }));

const STUB_SERVER = resolve(__dirname, "../../../../test/mcp-stub-server.mjs");
/** RNX-452: the stub serves a tool name that the brave-search tool policy (an allowlist) lets a run use. */
const STUB_TOOL = "brave_web_search";

describe("RNX-119 AC6: a collaborator's run uses the collaborator's MCP credentials only (test database, stub MCP server)", () => {
  const fake = new FakeProviderAdapter();
  /** Each user's connected providers, as McpUserService would decrypt them: the stub's env. */
  const connectedProviders = new Map<string, Map<string, Record<string, string>>>();
  const getUserConnectedProviders = jest.fn(
    async (userId: string, _workspaceId: string) => connectedProviders.get(userId) ?? new Map(),
  );
  let recordDir: string;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: AgentRunService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule(
      {
        imports: [ProvidersModule],
        providers: [
          AgentRunService,
          AgentRunPolicyService,
          AgentLinkService,
          WorkspaceQuotaService,
          AgentToolService,
          McpClientService,
          McpService,
          McpRegistryService,
          AgentRunMeterService,
          CreditService,
          PlatformSettingsService,
          ModelRegistryService,
          UsageService,
          { provide: McpUserService, useValue: { getUserConnectedProviders } },
          { provide: WebSearchService, useValue: {} },
          { provide: DocumentService, useValue: {} },
          {
            provide: AgentMemoryService,
            useValue: { getMemoryContext: async () => "", extractAndStore: async () => undefined },
          },
          { provide: KnowledgeService, useValue: {} },
          { provide: WorkspaceKnowledgeService, useValue: {} },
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
    service = moduleRef.get(AgentRunService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fake.requests.length = 0;
    connectedProviders.clear();
    getUserConnectedProviders.mockClear();
    recordDir = mkdtempSync(join(tmpdir(), "rnx119-stub-records-"));
    await createResolvableModel(prisma, { slug: "test-model", modelName: "test-model", maxTokens: 8192 });
    await prisma.tierRate.create({
      data: { tier: "standard", inputCreditsPerToken: 1, cachedCreditsPerToken: 1, outputCreditsPerToken: 1 },
    });
    await moduleRef.get(ModelRegistryService).refresh();
    // The real config (id `${provider}-${userId}`, the user's env); only the command runs the local stub. RNX-444: the
    // stub's env keys are its allowlist.
    const mcpService = moduleRef.get(McpService);
    const buildConfig = mcpService.buildConfigFromProvider.bind(mcpService);
    jest.spyOn(mcpService, "buildConfigFromProvider").mockImplementation((provider, env, userId) => {
      const config = buildConfig(provider, env, userId);
      return config && { ...config, command: process.execPath, args: [STUB_SERVER], allowedEnvKeys: Object.keys(env) };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(recordDir, { recursive: true, force: true });
  });

  afterAll(() => moduleRef?.close());

  /** A subscribed user funded with 1 credit, on a plan with this slug. */
  const newUser = async (planSlug?: string) => {
    const user = await createUser(prisma);
    // RNX-251: a package snapshot passes the run gate; RNX-76 B3 (D297): an "enterprise" user's also enables collaboration.
    await createPackageSnapshot(prisma, { userId: user.id, collaborationEnabled: planSlug === "enterprise" });
    await fundPaidWallet(prisma, user.id, "1");
    return user;
  };

  /** Connects "brave-search" for this user (RNX-444: GitHub is never started): the stub server named `name`, recording into its own file. */
  const connectGithub = (userId: string, name: string) =>
    connectedProviders.set(
      userId,
      new Map([["brave-search", { MCP_STUB_OWNER: name, MCP_STUB_RECORD_FILE: join(recordDir, `${name}.jsonl`), MCP_STUB_TOOL: STUB_TOOL }]]),
    );

  /** An Enterprise owner's shared workspace with an agent, the owner's brave-search connected, and an active collaborator. */
  const seed = async () => {
    const owner = await newUser("enterprise");
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    const agent = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, status: "active" });
    const collaborator = await newUser();
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: collaborator.id, role: "member", status: "active", joinedAt: new Date() },
    });
    connectGithub(owner.id, "owner");
    return { owner, workspace, agent, collaborator };
  };

  /** What the stub server of `name` recorded: one "started" per connection and one "call" per tool call. */
  const records = (name: string): { event: string }[] => {
    const file = join(recordDir, `${name}.jsonl`);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  };

  const offeredTools = () => (fake.requests[0].tools ?? []).map((t: any) => t.function.name);

  it("the owner has connected a tool and the collaborator has not: the owner's credential is never read or used", async () => {
    const { workspace, agent, collaborator } = await seed();
    fake.enqueue({ content: "No tools here" });

    const result = await service.chat(collaborator.id, agent.id, "Who answers?");

    expect(result.message.content).toBe("No tools here");
    expect(getUserConnectedProviders.mock.calls).toEqual([[collaborator.id, workspace.id]]);
    expect(offeredTools()).not.toContain(STUB_TOOL);
    expect(records("owner")).toEqual([]);
  });

  it("the collaborator has connected it: the tool runs on the collaborator's own server, never the owner's", async () => {
    const { workspace, agent, collaborator } = await seed();
    connectGithub(collaborator.id, "collaborator");
    fake.enqueue({ toolCalls: [{ name: STUB_TOOL, arguments: { caller: "run" } }] }, { content: "Done" });

    await service.chat(collaborator.id, agent.id, "Who answers?");

    expect(getUserConnectedProviders.mock.calls).toEqual([[collaborator.id, workspace.id]]);
    expect(offeredTools()).toContain(STUB_TOOL);
    const toolResults = (fake.requests[1].messages as { role: string; content: unknown }[]).filter((m) => m.role === "tool");
    expect(toolResults.map((m) => m.content)).toEqual(["answered by collaborator"]);
    expect(records("collaborator").map((r) => r.event)).toEqual(["started", "call"]);
    expect(records("owner")).toEqual([]);
  });

  it("the owner's own run uses the owner's server (control: the stub and the spy see an owner run)", async () => {
    const { owner, workspace, agent } = await seed();
    fake.enqueue({ toolCalls: [{ name: STUB_TOOL, arguments: { caller: "run" } }] }, { content: "Done" });

    await service.chat(owner.id, agent.id, "Who answers?");

    expect(getUserConnectedProviders.mock.calls).toEqual([[owner.id, workspace.id]]);
    expect(records("owner").map((r) => r.event)).toEqual(["started", "call"]);
  });

  it("RNX-121b-1 AC8: the collaborator runs A, A calls B and B uses an MCP tool: B's tool runs on the collaborator's own server, never the owner's", async () => {
    const { owner, workspace, agent, collaborator } = await seed();
    await setPeerRunLimits(prisma, { maxDepth: 1, maxAgentCalls: 3, callTimeoutSeconds: 30 });
    const callee = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, name: "MCP helper", systemPrompt: "CALLEE PROMPT", status: "active" });
    await prisma.agentLink.create({ data: { callerAgentId: agent.id, calleeAgentId: callee.id } });
    connectGithub(collaborator.id, "collaborator");
    fake.enqueue(
      { toolCalls: [{ name: "call_agent", arguments: { agent: "MCP helper", task: "who answers" } }] },
      { toolCalls: [{ name: STUB_TOOL, arguments: { caller: "hop" } }] },
      { content: "Helper done" },
      { content: "Done" },
    );

    const result = await service.chat(collaborator.id, agent.id, "Who answers?");

    expect(result.message.content).toBe("Done");
    expect(getUserConnectedProviders.mock.calls).toEqual([
      [collaborator.id, workspace.id],
      [collaborator.id, workspace.id],
    ]);
    const calleeRequests = fake.requests.filter((r) => String(r.messages[0].content).startsWith("CALLEE PROMPT"));
    expect(calleeRequests).toHaveLength(2);
    expect((calleeRequests[0].tools ?? []).map((t: any) => t.function.name)).toContain(STUB_TOOL);
    const calleeToolResults = (calleeRequests[1].messages as { role: string; content: unknown }[]).filter((m) => m.role === "tool");
    expect(calleeToolResults.map((m) => m.content)).toEqual(["answered by collaborator"]);
    expect(records("collaborator").map((r) => r.event)).toEqual(["started", "started", "call"]);
    expect(records("owner")).toEqual([]);
  });
});
