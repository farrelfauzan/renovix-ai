import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { TestingModule } from "@nestjs/testing";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { WorkspaceChannelController } from "./workspace-channel.controller";
import { WorkspaceService } from "../service/workspace.service";
import { WorkspaceMemberService } from "../service/workspace-member.service";
import { WorkspaceInviteService } from "../service/workspace-invite.service";
import { WorkspaceQuotaService } from "../service/workspace-quota.service";
import { WorkspaceKnowledgeService } from "../service/workspace-knowledge.service";
import { WebSearchController } from "../../mcp/controller/web-search.controller";
import { WebSearchService } from "../../mcp/service/web-search.service";
import { McpUserService } from "../../mcp/service/mcp-user.service";
import { EmailJobService } from "../../email/service/email-job.service";
import { EmbeddingService } from "../../knowledge/service/embedding.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createPackageSnapshot, createUser, createWorkspace } from "../../../../test/factories";
import { asSessionUser } from "../../../../test/as-session-user";

// RNX-218 (D237, PRD 10: workspace owner and collaborator): adding chunks to a workspace knowledge base, deleting a
// chunk and changing the workspace's web search policy are the workspace OWNER's only (requireRole(["owner"]) in the
// controllers). A collaborator is a member row with role "member" (what an invite stores, RNX-260); a legacy "admin"
// row (D49: retired, old rows remain) is a collaborator too. Reads and the caller's own Brave key stay open to every
// active member (R15). The owner's package enables collaboration (Enterprise, RNX-76 B3), so only the role decides.
// Real controllers and services on the test database; embeddings are a fixed unit vector and Brave's key check is a
// mocked global fetch (no provider is called).
jest.mock("../../../lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
jest.mock("../../email/service/email-job.service", () => ({ EmailJobService: class {} }));
jest.mock("../../knowledge/service/embedding.service", () => ({ EmbeddingService: class {} }));
jest.mock("../../knowledge/service/s3.service", () => ({ S3Service: class {} }));

type Actor = "owner" | "collaborator" | "legacyAdmin" | "outsider";
type User = { id: string; email: string };

const CONTENT = "rnx218 team note";
const BRAVE_KEY = "rnx218-marker-collaborator-brave-key";

const unit = (): number[] => {
  const vector = new Array(1024).fill(0);
  vector[0] = 1;
  return vector;
};

describe("RNX-218: knowledge base chunk writes and the web search policy are the workspace owner's (Fastify, test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let app: NestFastifyApplication;
  const embedding = {
    modelName: "test-model",
    embed: jest.fn(async (texts: string[]) => texts.map(() => ({ embedding: unit(), tokenCount: 1 }))),
    embedSingle: jest.fn(async () => ({ embedding: unit(), tokenCount: 1 })),
  };

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({
      controllers: [WorkspaceChannelController, WebSearchController],
      providers: [
        WorkspaceService,
        WorkspaceMemberService,
        WorkspaceInviteService,
        WorkspaceQuotaService,
        WorkspaceKnowledgeService,
        WebSearchService,
        McpUserService,
        { provide: ConfigService, useValue: new ConfigService({}) },
        { provide: EmailJobService, useValue: {} },
        { provide: EmbeddingService, useValue: embedding },
        { provide: S3Service, useValue: {} },
      ],
    }));
    app = await createFastifyApp(moduleRef);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    embedding.embed.mockClear();
    embedding.embedSingle.mockClear();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => app?.close());

  const insertChunk = async (knowledgeBaseId: string, content: string): Promise<string> => {
    const id = randomUUID();
    const vector = `[${unit().join(",")}]`;
    await prisma.$executeRaw`
      INSERT INTO "knowledge_chunks" (id, "knowledgeBaseId", content, metadata, embedding, "tokenCount", "createdAt", embedding_model, embedded_at)
      VALUES (${id}, ${knowledgeBaseId}, ${content}, '{}'::jsonb, ${vector}::vector, 1, now(), ${embedding.modelName}, now())`;
    return id;
  };

  // An Enterprise owner's workspace on the owner's channel: a collaborator (role "member", as an invite stores it),
  // a legacy "admin" row written directly as old data has it, and a user with no row; one base with one chunk.
  const setup = async () => {
    const users = {} as Record<Actor, User>;
    for (const actor of ["owner", "collaborator", "legacyAdmin", "outsider"] as const) users[actor] = await createUser(prisma);
    await createPackageSnapshot(prisma, { userId: users.owner.id, collaborationEnabled: true });
    const channel = await prisma.channel.create({ data: { userId: users.owner.id, name: "Team" } });
    const workspace = await createWorkspace(prisma, { ownerId: users.owner.id, channelId: channel.id });
    await prisma.workspaceMember.createMany({
      data: [
        { workspaceId: workspace.id, userId: users.owner.id, role: "owner", status: "active", joinedAt: new Date() },
        { workspaceId: workspace.id, userId: users.collaborator.id, role: "member", status: "active", joinedAt: new Date() },
        { workspaceId: workspace.id, userId: users.legacyAdmin.id, role: "admin", status: "active", joinedAt: new Date() },
      ],
    });
    const kb = await prisma.knowledgeBase.create({ data: { userId: users.owner.id, workspaceId: workspace.id, name: "Team KB" } });
    const chunkId = await insertChunk(kb.id, CONTENT);
    const chunksUrl = `/channels/${channel.id}/workspace/knowledge/${kb.id}/chunks`;
    return { users, channel, workspace, kb, chunkId, chunksUrl, as: (actor: Actor) => asSessionUser(users[actor]) };
  };
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const readChunks = (kbId: string) =>
    prisma.knowledgeChunk.findMany({ where: { knowledgeBaseId: kbId }, select: { id: true, content: true }, orderBy: { id: "asc" } });
  const readAppConfig = () => prisma.appConfig.findMany({ orderBy: { key: "asc" } });

  const addChunk = (ctx: Ctx, actor: Actor) =>
    app.inject({ method: "POST", url: ctx.chunksUrl, headers: ctx.as(actor), payload: { chunks: [{ content: `added by ${actor}` }] } });
  const deleteChunk = (ctx: Ctx, actor: Actor) =>
    app.inject({ method: "DELETE", url: `${ctx.chunksUrl}/${ctx.chunkId}`, headers: ctx.as(actor) });
  const putPolicy = (ctx: Ctx, actor: Actor) =>
    app.inject({
      method: "PUT",
      url: "/integrations/web-search/policy",
      headers: ctx.as(actor),
      payload: { workspaceId: ctx.workspace.id, preferredProvider: "duckduckgo", dailyLimitPerUser: 1 },
    });

  describe("AC1: a collaborator cannot add chunks to a workspace knowledge base", () => {
    it("collaborator → 403, no chunk stored, nothing embedded", async () => {
      const ctx = await setup();
      const before = await readChunks(ctx.kb.id);

      const res = await addChunk(ctx, "collaborator");

      expect(res.statusCode).toBe(403);
      expect(await readChunks(ctx.kb.id)).toEqual(before);
      expect(embedding.embed).not.toHaveBeenCalled();
    });

    it("owner → 201, the chunk is stored (positive control)", async () => {
      const ctx = await setup();

      const res = await addChunk(ctx, "owner");

      expect(res.statusCode).toBe(201);
      expect((await readChunks(ctx.kb.id)).map((chunk) => chunk.content).sort()).toEqual([CONTENT, "added by owner"].sort());
    });
  });

  describe("AC2: a collaborator cannot delete a chunk", () => {
    it("collaborator → 403, the chunk stays", async () => {
      const ctx = await setup();

      const res = await deleteChunk(ctx, "collaborator");

      expect(res.statusCode).toBe(403);
      expect(await readChunks(ctx.kb.id)).toEqual([{ id: ctx.chunkId, content: CONTENT }]);
    });

    it("owner → 200 { deleted: true }, the chunk is gone (positive control)", async () => {
      const ctx = await setup();

      const res = await deleteChunk(ctx, "owner");

      expect([res.statusCode, res.json()]).toEqual([200, { deleted: true }]);
      expect(await readChunks(ctx.kb.id)).toEqual([]);
    });
  });

  describe("AC3: a legacy \"admin\" member row (D49) has no write on the three routes", () => {
    it("adding a chunk → 403, no chunk stored", async () => {
      const ctx = await setup();

      const res = await addChunk(ctx, "legacyAdmin");

      expect(res.statusCode).toBe(403);
      expect(await readChunks(ctx.kb.id)).toEqual([{ id: ctx.chunkId, content: CONTENT }]);
      expect(embedding.embed).not.toHaveBeenCalled();
    });

    it("deleting a chunk → 403, the chunk stays", async () => {
      const ctx = await setup();

      const res = await deleteChunk(ctx, "legacyAdmin");

      expect(res.statusCode).toBe(403);
      expect(await readChunks(ctx.kb.id)).toEqual([{ id: ctx.chunkId, content: CONTENT }]);
    });

    it("updating the web search policy → 403, no policy stored", async () => {
      const ctx = await setup();

      const res = await putPolicy(ctx, "legacyAdmin");

      expect(res.statusCode).toBe(403);
      expect(await readAppConfig()).toEqual([]);
    });

    it("the owner updates the web search policy → 200, stored (positive control)", async () => {
      const ctx = await setup();

      const res = await putPolicy(ctx, "owner");

      expect(res.statusCode).toBe(200);
      expect((await readAppConfig()).map((row) => row.key)).toEqual([`web_search_policy:${ctx.workspace.id}`]);
    });
  });

  describe("AC4: a non-member is refused on the three routes", () => {
    it("add chunk, delete chunk and update policy → 403 each, nothing changes", async () => {
      const ctx = await setup();

      const statuses = [
        (await addChunk(ctx, "outsider")).statusCode,
        (await deleteChunk(ctx, "outsider")).statusCode,
        (await putPolicy(ctx, "outsider")).statusCode,
      ];

      expect(statuses).toEqual([403, 403, 403]);
      expect(await readChunks(ctx.kb.id)).toEqual([{ id: ctx.chunkId, content: CONTENT }]);
      expect(await readAppConfig()).toEqual([]);
    });
  });

  describe("AC5 (regression): a collaborator still reads, searches and manages their own Brave key", () => {
    it("lists chunks and searches the knowledge base (200, the base's content)", async () => {
      const ctx = await setup();

      const list = await app.inject({ method: "GET", url: ctx.chunksUrl, headers: ctx.as("collaborator") });
      const search = await app.inject({
        method: "POST",
        url: `/channels/${ctx.channel.id}/workspace/knowledge/search`,
        headers: ctx.as("collaborator"),
        payload: { query: "team note" },
      });

      expect([list.statusCode, search.statusCode]).toEqual([200, 200]);
      expect(list.json().chunks).toEqual([expect.objectContaining({ content: CONTENT })]);
      expect(search.json()).toEqual([expect.objectContaining({ content: CONTENT, knowledge_base_id: ctx.kb.id })]);
    });

    it("reads the web search policy (200)", async () => {
      const ctx = await setup();

      const res = await app.inject({
        method: "GET",
        url: `/integrations/web-search/policy?workspaceId=${ctx.workspace.id}`,
        headers: ctx.as("collaborator"),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ preferredProvider: "brave-search" });
    });

    it("sets their own Brave key in the workspace and switches it off there (200 each; the key is checked with a mocked Brave)", async () => {
      const ctx = await setup();
      jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
        new Response(JSON.stringify({ web: { results: [] } }), { status: 200, headers: { "content-type": "application/json" } }),
      );

      const put = await app.inject({
        method: "PUT",
        url: "/integrations/web-search/brave/key",
        headers: ctx.as("collaborator"),
        payload: { workspaceId: ctx.workspace.id, apiKey: BRAVE_KEY },
      });
      const switchedOn = await prisma.workspaceMcpConnection.findMany({ select: { workspaceId: true } });
      const del = await app.inject({
        method: "DELETE",
        url: `/integrations/web-search/brave/key?workspaceId=${ctx.workspace.id}`,
        headers: ctx.as("collaborator"),
      });

      expect([put.statusCode, del.statusCode]).toEqual([200, 200]);
      expect(put.json()).toMatchObject({ connected: true, provider: "brave-search" });
      expect(del.json()).toEqual({ disconnected: true, provider: "web-search-brave" });
      expect(switchedOn).toEqual([{ workspaceId: ctx.workspace.id }]);
      expect(await prisma.workspaceMcpConnection.count()).toBe(0);
      expect(await prisma.userMcpCredential.findMany({ select: { userId: true } })).toEqual([{ userId: ctx.users.collaborator.id }]);
    });
  });
});
