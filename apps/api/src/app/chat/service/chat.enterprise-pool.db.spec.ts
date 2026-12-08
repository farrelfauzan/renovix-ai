import { ConfigModule } from "@nestjs/config";
import { TestingModule } from "@nestjs/testing";
import { ChatService } from "./chat.service";
import { ConversationService } from "./conversation.service";
import { CreditService } from "../../billing/service/credit.service";
import { ModelRegistryService } from "../../config/model-registry.service";
import { DocumentService } from "../../document/service/document.service";
import { EmbeddingService } from "../../knowledge/service/embedding.service";
import { UsageService } from "../../usage/service/usage.service";
import { ProvidersModule } from "../../providers/providers.module";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { fundPaidWallet } from "../../../../test/credit-funding";
import { createCompanyPool } from "../../../../test/company-pool";
import { FakeProviderAdapter, withFakeProvider } from "../../../../test/fake-provider";
import { realPromptTuning } from "../../../../test/real-prompt-tuning";
import { createResolvableModel } from "../../../../test/provider-model";

// RNX-31 (31a): the home chat is personal (docs/credits.md section 5): a member of an Enterprise workspace whose owner
// has a funded company pool pays their home chat from their own wallet, and the pool is untouched. The REAL ChatService,
// CreditService and PromptTuningService run; EmbeddingService.embedSingle answers locally, so no request leaves.
jest.mock("./conversation.service", () => ({ ConversationService: class {} }));
jest.mock("../../document/service/document.service", () => ({ DocumentService: class {} }));
jest.mock("../../usage/service/usage.service", () => ({ UsageService: class {} }));

describe("RNX-31: a company member's home chat stays personal (test database)", () => {
  const fake = new FakeProviderAdapter();
  const tuning = realPromptTuning();
  let moduleRef: TestingModule;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule(
      {
        imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), ProvidersModule],
        providers: [
          ChatService,
          CreditService,
          ModelRegistryService,
          ...tuning.providers,
          { provide: ConversationService, useValue: {} },
          { provide: DocumentService, useValue: {} },
          { provide: UsageService, useValue: { logUsage: async () => undefined } },
        ],
      },
      (b) => withFakeProvider(b, fake),
    ));
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    fake.requests.length = 0;
    await prisma.tierRate.create({
      data: { tier: "standard", inputCreditsPerToken: 1, cachedCreditsPerToken: 1, outputCreditsPerToken: 1 },
    });
    await createResolvableModel(prisma, { slug: "home-model", modelName: "home-model", maxTokens: 8192 });
    await moduleRef.get(ModelRegistryService).refresh();
    jest.spyOn(moduleRef.get(EmbeddingService), "embedSingle").mockResolvedValue({ embedding: Array.from({ length: 1024 }, () => 0), tokenCount: 1 });
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await moduleRef?.close();
    tuning.restoreEnv();
  });

  it("the member's home chat reserves and charges their own paid wallet; the company pool is untouched", async () => {
    const owner = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true });
    const company = await createCompanyPool(prisma, owner.id, "1");
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    const member = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: member.id });
    await fundPaidWallet(prisma, member.id, "1");
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: member.id, role: "member", status: "active", joinedAt: new Date() },
    });
    fake.enqueue({ content: "Hello", usage: { prompt_tokens: 10, completion_tokens: 5 } });

    await moduleRef.get(ChatService).createCompletion(
      { model: "home-model", messages: [{ role: "user", content: "Hi" }], store: false },
      { id: member.id, email: "member@test.local" },
    );

    const reservations = await prisma.creditReservation.findMany({ include: { account: true } });
    expect(reservations.map((r) => [r.account.userId, r.account.companyId, r.status])).toEqual([[member.id, null, "settled"]]);
    const pool = await prisma.creditAccount.findUniqueOrThrow({ where: { companyId_wallet: { companyId: company.id, wallet: "paid" } } });
    expect([pool.balance.toFixed(6), pool.held.toFixed(6)]).toEqual(["1.000000", "0.000000"]);
    const personal = await prisma.creditAccount.findUniqueOrThrow({ where: { userId_wallet: { userId: member.id, wallet: "paid" } } });
    expect(personal.balance.lessThan(1)).toBe(true);
  });
});
