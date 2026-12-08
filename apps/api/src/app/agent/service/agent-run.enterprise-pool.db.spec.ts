import { TestingModule } from "@nestjs/testing";
import { AgentRunService } from "./agent-run.service";
import { AgentRunPolicyService } from "./agent-run-policy.service";
import { AgentLinkService } from "./agent-link.service";
import { AgentMemoryService } from "./agent-memory.service";
import { AgentRunMeterService } from "./agent-run-meter.service";
import { AgentToolService } from "./agent-tool.service";
import { KnowledgeService } from "../../knowledge/service/knowledge.service";
import { WorkspaceKnowledgeService } from "../../workspace/service/workspace-knowledge.service";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { UsageService } from "../../usage/service/usage.service";
import { GuardrailService } from "../../guardrail/service/guardrail.service";
import { ModelRegistryService } from "../../config/model-registry.service";
import { CreditService } from "../../billing/service/credit.service";
import { CreditsExhaustedException } from "../../billing/errors/credits-exhausted.exception";
import { POOL_CREDITS_EXHAUSTED_MESSAGE } from "../../billing/config/pool-credits-exhausted-message";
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
import { assertCreditLedgerInvariants } from "../../../../test/credit-ledger-invariants";
import { CompanyRoleService } from "../../company/service/company-role.service";
import { CompanyTransferService } from "../../company/service/company-transfer.service";

// RNX-31 (31a): the Enterprise pool on agent chat (docs/credits.md section 5, D81). Inside a workspace whose owner has
// a company, the owner's and every active member's runs reserve and settle on the company pool (the company's paid
// wallet), with the runner as memberUserId on every usage entry; the personal-plan 403 is skipped when the pool pays;
// an empty pool answers CREDITS_EXHAUSTED with the ask-your-admin message and charges nothing. Anyone else running the
// company's public agent pays from their own wallet. Real AgentRunService, run policy, CreditPayerService, meter,
// CreditService, AgentMemoryService and UsageService on the test database; fake provider. These collaborators load
// ESM-only packages and are stubbed.
jest.mock("./agent-tool.service", () => ({ AgentToolService: class {} }));
jest.mock("../../knowledge/service/knowledge.service", () => ({ KnowledgeService: class {} }));
jest.mock("../../guardrail/service/guardrail.service", () => ({ GuardrailService: class {} }));

const AGENT_PROMPT = "COMPANY AGENT PROMPT";

describe("RNX-31: members spend the company pool inside an Enterprise workspace (test database, fake provider)", () => {
  const fake = new FakeProviderAdapter();
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: AgentRunService;
  let memory: AgentMemoryService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule(
      {
        imports: [ProvidersModule],
        providers: [
          AgentRunService,
          AgentRunPolicyService,
          AgentLinkService,
          AgentMemoryService,
          WorkspaceQuotaService,
          AgentRunMeterService,
          CreditService,
          PlatformSettingsService,
          ModelRegistryService,
          UsageService,
          CompanyRoleService,
          CompanyTransferService,
          { provide: KnowledgeService, useValue: {} },
          { provide: WorkspaceKnowledgeService, useValue: {} },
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
    service = moduleRef.get(AgentRunService);
    memory = moduleRef.get(AgentMemoryService);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fake.requests.length = 0;
    await createResolvableModel(prisma, { slug: "test-model", modelName: "test-model", maxTokens: 8192 });
    // Standard 1 / 1 / 1: a call costs its token count in micro-credits.
    await prisma.tierRate.create({
      data: { tier: "standard", inputCreditsPerToken: 1, cachedCreditsPerToken: 1, outputCreditsPerToken: 1 },
    });
    await moduleRef.get(ModelRegistryService).refresh();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  /** A user, with a package when `subscribed`, and `credits` on their own paid wallet (none for "0"). */
  const newUser = async ({ subscribed = true, credits = "1", collaborationEnabled = false } = {}) => {
    const user = await createUser(prisma);
    if (subscribed) await createPackageSnapshot(prisma, { userId: user.id, collaborationEnabled });
    if (credits !== "0") await fundPaidWallet(prisma, user.id, credits);
    return user;
  };

  /** An active member row of this workspace. */
  const addMember = (workspaceId: string, userId: string) =>
    prisma.workspaceMember.create({ data: { workspaceId, userId, role: "member", status: "active", joinedAt: new Date() } });

  /**
   * An Enterprise owner (collaboration on unless told otherwise, 1 credit of their own) with a company whose pool holds
   * `poolCredits`, and a workspace of the owner with its owner member row and an active agent (public when asked).
   */
  const seedCompanyWorkspace = async ({ poolCredits = "1", isPublic = false, collaborationEnabled = true } = {}) => {
    const owner = await newUser({ collaborationEnabled });
    const company = await createCompanyPool(prisma, owner.id, poolCredits);
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active", joinedAt: new Date() },
    });
    const agent = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, systemPrompt: AGENT_PROMPT, status: "active", isPublic });
    return { owner, company, workspace, agent };
  };

  /** One chat; waits for its (asynchronous) memory extraction to end, so the next run's calls do not interleave. */
  const chat = async (userId: string, agentId: string, message: string) => {
    const extraction = jest.spyOn(memory, "extractAndStore");
    const result = await service.chat(userId, agentId, message);
    await Promise.all(extraction.mock.results.map((r) => r.value));
    extraction.mockRestore();
    return result;
  };

  const poolOf = (companyId: string) =>
    prisma.creditAccount.findUniqueOrThrow({ where: { companyId_wallet: { companyId, wallet: "paid" } } });

  const walletOf = (userId: string) =>
    prisma.creditAccount.findUnique({ where: { userId_wallet: { userId, wallet: "paid" } } });

  /** Every reservation as [whose account: the company id or the user id, wallet, status], oldest first. */
  const reservationOwners = async () => {
    const reservations = await prisma.creditReservation.findMany({ include: { account: true }, orderBy: { createdAt: "asc" } });
    return reservations.map((r) => [r.account.companyId ?? r.account.userId, r.wallet, r.status]);
  };

  /** Every usage entry as [whose account, memberUserId]. */
  const usageOwners = async () => {
    const entries = await prisma.creditLedgerEntry.findMany({ where: { type: "usage" }, include: { account: true }, orderBy: { createdAt: "asc" } });
    return entries.map((e) => [e.account.companyId ?? e.account.userId, e.memberUserId]);
  };

  /** The rejection of `promise`: a 402 CREDITS_EXHAUSTED with the ask-your-admin message. */
  const expectPoolExhausted = async (promise: Promise<unknown>) => {
    const actual = await promise.then(() => null, (err: unknown) => err);
    expect(actual).toBeInstanceOf(CreditsExhaustedException);
    expect((actual as CreditsExhaustedException).getResponse()).toEqual({
      statusCode: 402,
      code: "CREDITS_EXHAUSTED",
      message: POOL_CREDITS_EXHAUSTED_MESSAGE,
    });
  };

  describe("AC1: a member without a personal plan runs on the pool until it is empty", () => {
    it("the run is charged to the pool with the member on the ledger entry; the empty pool then refuses the next run with the readable message and charges nothing", async () => {
      const { company, workspace, agent } = await seedCompanyWorkspace({ poolCredits: "0.01" });
      const member = await newUser({ subscribed: false, credits: "0" });
      await addMember(workspace.id, member.id);
      // 9000 + 1000 tokens: 0.01 credits, the whole pool.
      fake.enqueue({ content: "pool answer", usage: { prompt_tokens: 9000, completion_tokens: 1000 } });

      await service.assertRunCanStart(member.id, agent.id, "Hi");
      const result = await chat(member.id, agent.id, "Hi");

      expect(result.message.content).toBe("pool answer");
      expect(await reservationOwners()).toEqual([[company.id, "paid", "settled"]]);
      expect(await usageOwners()).toEqual([[company.id, member.id]]);
      const pool = await poolOf(company.id);
      expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["0.000000", "0.000000"]);
      expect(await walletOf(member.id)).toBeNull();
      const requestsBefore = fake.requests.length;

      await expectPoolExhausted(service.assertRunCanStart(member.id, agent.id, "Again"));
      await expectPoolExhausted(service.chat(member.id, agent.id, "Again"));

      expect(fake.requests).toHaveLength(requestsBefore);
      expect(await prisma.creditReservation.count()).toBe(1);
      expect(await prisma.creditLedgerEntry.count({ where: { type: "usage" } })).toBe(1);
      const poolAfter = await poolOf(company.id);
      expect([poolAfter.balance.toFixed(6), poolAfter.held.toFixed(6)]).toEqual(["0.000000", "0.000000"]);
      await assertCreditLedgerInvariants(prisma);
    });

    it("control: the same member without a plan in a workspace whose owner has no company is refused with the personal-plan 403", async () => {
      const owner = await newUser({ collaborationEnabled: true });
      const workspace = await createWorkspace(prisma, { ownerId: owner.id });
      const agent = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, status: "active" });
      const member = await newUser({ subscribed: false, credits: "0" });
      await addMember(workspace.id, member.id);

      await expect(service.assertRunCanStart(member.id, agent.id, "Hi")).rejects.toThrow("Active subscription required to use AI Agents.");
      await expect(service.chat(member.id, agent.id, "Hi")).rejects.toThrow("Active subscription required to use AI Agents.");

      expect(fake.requests).toHaveLength(0);
      expect(await prisma.creditReservation.count()).toBe(0);
    });
  });

  it("the owner's own run inside the company workspace spends the pool; the owner's own wallet is untouched", async () => {
    const { owner, company, agent } = await seedCompanyWorkspace();
    fake.enqueue({ content: "owner answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await chat(owner.id, agent.id, "Hi");

    expect(await reservationOwners()).toEqual([[company.id, "paid", "settled"]]);
    expect(await usageOwners()).toEqual([[company.id, owner.id]]);
    expect((await poolOf(company.id)).balance.toFixed(6)).toBe("0.999890");
    expect((await walletOf(owner.id))?.balance.toFixed(6)).toBe("1.000000");
    await assertCreditLedgerInvariants(prisma);
  });

  it("a member with their own plan, inside the workspace, spends the pool and leaves their personal wallet untouched", async () => {
    const { company, workspace, agent } = await seedCompanyWorkspace();
    const member = await newUser();
    await addMember(workspace.id, member.id);
    fake.enqueue({ content: "member answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await service.assertRunCanStart(member.id, agent.id, "Hi");
    await chat(member.id, agent.id, "Hi");

    expect(await reservationOwners()).toEqual([[company.id, "paid", "settled"]]);
    expect(await usageOwners()).toEqual([[company.id, member.id]]);
    const personal = await walletOf(member.id);
    expect([personal?.balance.toFixed(6), personal?.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
  });

  it("D81: the memory extraction after a member's inside run spends the pool too, with the member on its entry", async () => {
    const { company, workspace, agent } = await seedCompanyWorkspace();
    const member = await newUser({ subscribed: false, credits: "0" });
    await addMember(workspace.id, member.id);
    // RNX-284: the memory extraction runs only with its timeout setting, as its own metered run (own reservation).
    await prisma.platformSetting.create({ data: { name: "memoryExtractionTimeoutSeconds", value: 15 } });
    fake.enqueue({ content: "member answer", usage: { prompt_tokens: 100, completion_tokens: 10 } }, { content: "[]", usage: { prompt_tokens: 50, completion_tokens: 2 } });

    await chat(member.id, agent.id, "Hi");

    expect(fake.requests).toHaveLength(2);
    expect(await reservationOwners()).toEqual([
      [company.id, "paid", "settled"],
      [company.id, "paid", "settled"],
    ]);
    expect(await usageOwners()).toEqual([
      [company.id, member.id],
      [company.id, member.id],
    ]);
    expect(await walletOf(member.id)).toBeNull();
  });

  describe("AC2 (b): a member of another company runs this company's public agent", () => {
    it("the run is charged to their own wallet and the pool is untouched", async () => {
      const { company, agent } = await seedCompanyWorkspace({ isPublic: true });
      const other = await seedCompanyWorkspace();
      const otherMember = await newUser();
      await addMember(other.workspace.id, otherMember.id);
      fake.enqueue({ content: "outside answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

      await service.assertRunCanStart(otherMember.id, agent.id, "Hi");
      await chat(otherMember.id, agent.id, "Hi");

      expect(await reservationOwners()).toEqual([[otherMember.id, "paid", "settled"]]);
      expect(await usageOwners()).toEqual([[otherMember.id, otherMember.id]]);
      expect((await walletOf(otherMember.id))?.balance.toFixed(6)).toBe("0.999890");
      for (const companyId of [company.id, other.company.id]) {
        const pool = await poolOf(companyId);
        expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
      }
    });
  });

  it("D610: a member removed from the company workspace runs its public agent outside: charged to their own wallet, the pool untouched", async () => {
    const { company, workspace, agent } = await seedCompanyWorkspace({ isPublic: true });
    const removed = await newUser();
    await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: removed.id, role: "member", status: "removed", joinedAt: new Date() } });
    fake.enqueue({ content: "outside answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await service.assertRunCanStart(removed.id, agent.id, "Hi");
    await chat(removed.id, agent.id, "Hi");

    expect(await reservationOwners()).toEqual([[removed.id, "paid", "settled"]]);
    expect(await usageOwners()).toEqual([[removed.id, removed.id]]);
    expect((await walletOf(removed.id))?.balance.toFixed(6)).toBe("0.999890");
    const pool = await poolOf(company.id);
    expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
  });

  it("an active member of a company workspace whose owner's plan does not allow collaboration runs its public agent outside: charged to their own wallet, the pool untouched", async () => {
    const { company, workspace, agent } = await seedCompanyWorkspace({ isPublic: true, collaborationEnabled: false });
    const member = await newUser();
    await addMember(workspace.id, member.id);
    fake.enqueue({ content: "outside answer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await service.assertRunCanStart(member.id, agent.id, "Hi");
    await chat(member.id, agent.id, "Hi");

    expect(await reservationOwners()).toEqual([[member.id, "paid", "settled"]]);
    expect(await usageOwners()).toEqual([[member.id, member.id]]);
    expect((await walletOf(member.id))?.balance.toFixed(6)).toBe("0.999890");
    const pool = await poolOf(company.id);
    expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
  });

  it("RNX-56 AC5: after a transfer, a member's run in a moved workspace is charged to the pool (through the new owner), not to the member or the previous owner", async () => {
    const { owner, company, workspace, agent } = await seedCompanyWorkspace();
    const newOwner = await newUser({ subscribed: false, credits: "0" });
    const member = await newUser();
    for (const user of [newOwner, member]) await addMember(workspace.id, user.id);
    await moduleRef.get(CompanyTransferService).transfer({ actorUserId: owner.id, toUserId: newOwner.id });
    fake.enqueue({ content: "pool answer after transfer", usage: { prompt_tokens: 100, completion_tokens: 10 } });

    await service.assertRunCanStart(member.id, agent.id, "Hi");
    await chat(member.id, agent.id, "Hi");

    expect(await reservationOwners()).toEqual([[company.id, "paid", "settled"]]);
    expect(await usageOwners()).toEqual([[company.id, member.id]]);
    expect((await poolOf(company.id)).balance.toFixed(6)).toBe("0.999890");
    expect((await walletOf(member.id))?.balance.toFixed(6)).toBe("1.000000");
    expect((await walletOf(owner.id))?.balance.toFixed(6)).toBe("1.000000");
    await assertCreditLedgerInvariants(prisma);
  });
});
