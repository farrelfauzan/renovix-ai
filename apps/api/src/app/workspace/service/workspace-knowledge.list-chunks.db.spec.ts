import { TestingModule } from "@nestjs/testing";
import { WorkspaceKnowledgeService } from "./workspace-knowledge.service";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { EmbeddingService } from "../../knowledge/service/embedding.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser, createWorkspace } from "../../../../test/factories";

// RNX-143: WorkspaceKnowledgeService.listChunks on the test database, written before the chunk list moved onto the
// query builder and unchanged after it: newest first, paged, five fields per chunk, the total of that base only.
jest.mock("../../knowledge/service/embedding.service", () => ({ EmbeddingService: class {} }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));

describe("RNX-143: WorkspaceKnowledgeService.listChunks (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: WorkspaceKnowledgeService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      providers: [
        WorkspaceKnowledgeService,
        { provide: EmbeddingService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: WorkspaceQuotaService, useValue: {} },
      ],
    }));
    service = moduleRef.get(WorkspaceKnowledgeService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  /** A chunk of this base created `second` seconds after a fixed time (no embedding: the list does not read it). */
  const seedChunk = (id: string, knowledgeBaseId: string, second: number) =>
    prisma.$executeRaw`
      INSERT INTO "knowledge_chunks" (id, "knowledgeBaseId", content, metadata, "tokenCount", "createdAt", embedding_model, embedded_at)
      VALUES (${id}, ${knowledgeBaseId}, ${`content of ${id}`}, ${JSON.stringify({ tag: id })}::jsonb, 5,
        ${new Date(Date.UTC(2026, 0, 1, 0, 0, second))}, 'model-test', now())`;

  /** A workspace base with five chunks and a second base of the same workspace with one; the five ids, newest first. */
  const seed = async () => {
    const owner = await createUser(prisma);
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    const kb = await prisma.knowledgeBase.create({ data: { userId: owner.id, workspaceId: workspace.id, name: "team" } });
    const other = await prisma.knowledgeBase.create({ data: { userId: owner.id, workspaceId: workspace.id, name: "other" } });
    for (let i = 1; i <= 5; i++) await seedChunk(`c${i}`, kb.id, i);
    await seedChunk("x1", other.id, 9);
    return { workspace, kb, newestFirst: ["c5", "c4", "c3", "c2", "c1"] };
  };

  it("every chunk of that base only, newest first, five fields each, with the base's total", async () => {
    const { workspace, kb, newestFirst } = await seed();

    const actual = await service.listChunks(workspace.id, kb.id);

    expect(actual.chunks.map((c) => c.id)).toEqual(newestFirst);
    expect(actual.total).toBe(5);
    expect(actual.chunks[0]).toEqual({
      id: "c5", content: "content of c5", metadata: { tag: "c5" }, tokenCount: 5, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 5)),
    });
  });

  it("pages of 2: the first, a middle and the last page; the total is always the base's", async () => {
    const { workspace, kb, newestFirst } = await seed();

    const actualFirst = await service.listChunks(workspace.id, kb.id, { limit: 2, offset: 0 });
    const actualMiddle = await service.listChunks(workspace.id, kb.id, { limit: 2, offset: 2 });
    const actualLast = await service.listChunks(workspace.id, kb.id, { limit: 2, offset: 4 });

    expect(actualFirst.chunks.map((c) => c.id)).toEqual(newestFirst.slice(0, 2));
    expect(actualMiddle.chunks.map((c) => c.id)).toEqual(newestFirst.slice(2, 4));
    expect(actualLast.chunks.map((c) => c.id)).toEqual(newestFirst.slice(4));
    expect([actualFirst.total, actualMiddle.total, actualLast.total]).toEqual([5, 5, 5]);
    expect(Object.keys(actualFirst).sort()).toEqual(["chunks", "total"]);
  });
});
