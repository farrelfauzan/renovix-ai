import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import type { KnowledgeBase } from "@generated/prisma/client.js";
import { EmbeddingService } from "../../knowledge/service/embedding.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { chunkMarkdown } from "../../knowledge/utils/markdown-chunker";
import { KnowledgeBaseRepository } from "../../knowledge/repository/knowledge-base.repository";
import { KnowledgeChunkRepository } from "../../knowledge/repository/knowledge-chunk.repository";
import { WorkspaceMemberRepository } from "../repository/workspace-member.repository";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { purgeCutoff } from "../../../common/utils/purge-cutoff";
import { withPurgeAt } from "../../../common/utils/with-purge-at";
import { DELETED_LIST_LIMIT } from "../../../common/config/deleted-list-limit";

@Injectable()
export class WorkspaceKnowledgeService {
  private readonly logger = new Logger(WorkspaceKnowledgeService.name);

  constructor(
    private readonly embeddingService: EmbeddingService,
    private readonly s3Service: S3Service,
    private readonly knowledgeChunks: KnowledgeChunkRepository,
    private readonly workspaceMembers: WorkspaceMemberRepository,
    private readonly quotaService: WorkspaceQuotaService,
    private readonly knowledgeBases: KnowledgeBaseRepository,
  ) {}

  /**
   * Whether this user may search this knowledge base in an agent run (RX-116, D71). A personal base: only its owner.
   * A workspace base: a current (active) member of its workspace, and the workspace owner's plan allows collaboration
   * (the owner always passes, `WorkspaceQuotaService.isCollaborationAllowed`). The one place this is decided, so
   * other run paths reuse it.
   */
  async canSearchKnowledgeBase(
    userId: string,
    knowledgeBase: Pick<KnowledgeBase, "userId" | "workspaceId">,
  ): Promise<boolean> {
    if (!knowledgeBase.workspaceId) return knowledgeBase.userId === userId;
    const member = await this.workspaceMembers.findMembership(knowledgeBase.workspaceId, userId);
    if (member?.status !== "active") return false;
    return this.quotaService.isCollaborationAllowed(knowledgeBase.workspaceId, userId);
  }

  async createKnowledgeBase(
    workspaceId: string,
    userId: string,
    data: { name: string; description?: string },
  ) {
    return this.knowledgeBases.createWorkspaceKnowledgeBase(workspaceId, userId, data.name, data.description ?? null);
  }

  async listKnowledgeBases(workspaceId: string) {
    return this.knowledgeBases.listActiveWorkspaceKnowledgeBases(workspaceId);
  }

  async getKnowledgeBase(workspaceId: string, id: string) {
    const kb = await this.knowledgeBases.findKnowledgeBaseWithChunkCount(id);

    if (!kb || kb.workspaceId !== workspaceId) {
      throw new NotFoundException("Knowledge base not found");
    }

    return kb;
  }

  /** RNX-145: soft-deletes this workspace knowledge base, by this user (deletedAt, deletedById); its chunks stay. */
  async deleteKnowledgeBase(workspaceId: string, id: string, userId: string) {
    await this.getKnowledgeBase(workspaceId, id);
    await this.knowledgeBases.softDeleteKnowledgeBase(id, userId);
  }

  /** RNX-126: the deleted knowledge bases of this workspace, newest-deleted first, each with its purgeAt. */
  async listDeletedKnowledgeBases(workspaceId: string) {
    const knowledgeBases = await this.knowledgeBases.listDeletedWorkspaceKnowledgeBases(workspaceId, DELETED_LIST_LIMIT, purgeCutoff(new Date()));
    return knowledgeBases.map(withPurgeAt);
  }

  /** RNX-126: restores this workspace's deleted knowledge base; 404 for another workspace's or a live one. */
  async restoreKnowledgeBase(workspaceId: string, id: string) {
    return this.knowledgeBases.restoreWorkspaceKnowledgeBase(id, workspaceId, purgeCutoff(new Date()));
  }

  async uploadMarkdown(
    workspaceId: string,
    knowledgeBaseId: string,
    userId: string,
    file: { filename: string; buffer: Buffer },
  ) {
    const kb = await this.getKnowledgeBase(workspaceId, knowledgeBaseId);

    if (!file.filename.endsWith(".md")) {
      throw new BadRequestException("Only .md files are supported");
    }

    const content = file.buffer.toString("utf-8");
    const chunks = chunkMarkdown(content, file.filename);

    if (chunks.length === 0) {
      throw new BadRequestException("File produced no chunks");
    }

    const texts = chunks.map((c) => c.content);
    const embeddings = await this.embeddingService.embed(texts);

    // Upload the original file only now, so a failed chunk or embedding leaves nothing in S3
    const s3Key = this.s3Service.buildKey(
      `workspace-${workspaceId}`,
      kb.id,
      file.filename,
    );
    await this.s3Service.upload(s3Key, file.buffer, "text/markdown");

    let created: unknown[];
    try {
      created = await this.insertUploadedChunks(kb.id, userId, s3Key, chunks, embeddings);
    } catch (err) {
      await this.deleteUploadedFile(s3Key);
      throw err;
    }

    return {
      filename: file.filename,
      chunksInserted: created.length,
    };
  }

  /** Best effort: logs the key only when the delete fails, so the caller still gets the original error. */
  private async deleteUploadedFile(s3Key: string): Promise<void> {
    try {
      await this.s3Service.delete(s3Key);
    } catch {
      this.logger.error(`Could not delete ${s3Key} from S3 after a failed upload`);
    }
  }

  private async insertUploadedChunks(
    knowledgeBaseId: string,
    userId: string,
    s3Key: string,
    chunks: ReturnType<typeof chunkMarkdown>,
    embeddings: Awaited<ReturnType<EmbeddingService["embed"]>>,
  ) {
    return this.knowledgeChunks.insertChunks(
      knowledgeBaseId,
      this.embeddingService.modelName,
      chunks.map((chunk, i) => ({
        content: chunk.content,
        metadata: { ...chunk.metadata, s3Key, uploadedBy: userId },
        embedding: embeddings[i].embedding,
        tokenCount: embeddings[i].tokenCount,
      })),
    );
  }

  async addChunks(
    workspaceId: string,
    knowledgeBaseId: string,
    userId: string,
    chunks: { content: string; metadata?: Record<string, unknown> }[],
  ) {
    const kb = await this.getKnowledgeBase(workspaceId, knowledgeBaseId);

    const texts = chunks.map((c) => c.content);
    const embeddings = await this.embeddingService.embed(texts);

    const created = await this.knowledgeChunks.insertChunks(
      kb.id,
      this.embeddingService.modelName,
      chunks.map((chunk, i) => ({
        content: chunk.content,
        metadata: { ...(chunk.metadata ?? {}), addedBy: userId },
        embedding: embeddings[i].embedding,
        tokenCount: embeddings[i].tokenCount,
      })),
    );

    return { inserted: created.length };
  }

  async listChunks(
    workspaceId: string,
    knowledgeBaseId: string,
    options?: { limit?: number; offset?: number },
  ) {
    await this.getKnowledgeBase(workspaceId, knowledgeBaseId);

    const limit = options?.limit ?? 50;
    const offset = options?.offset ?? 0;

    const [chunks, total] = await Promise.all([
      this.knowledgeChunks.listChunks(knowledgeBaseId, limit, offset),
      this.knowledgeChunks.countChunks(knowledgeBaseId),
    ]);

    return { chunks, total };
  }

  async deleteChunk(
    workspaceId: string,
    knowledgeBaseId: string,
    chunkId: string,
  ) {
    await this.getKnowledgeBase(workspaceId, knowledgeBaseId);

    const chunk = await this.knowledgeChunks.findChunkById(chunkId);

    if (!chunk || chunk.knowledgeBaseId !== knowledgeBaseId) {
      throw new NotFoundException("Chunk not found");
    }

    await this.knowledgeChunks.deleteChunk(chunkId);
  }

  async searchWorkspaceKnowledge(workspaceId: string, query: string, topK = 5) {
    const { embedding } = await this.embeddingService.embedSingle(query);

    const results = await this.knowledgeChunks.searchWorkspaceChunks(
      workspaceId,
      embedding,
      this.embeddingService.modelName,
      topK,
    );

    return results;
  }

  /**
   * The `topK` chunks of this one workspace base closest to `query` (RX-116). No access check: the caller decides
   * first with `canSearchKnowledgeBase`.
   */
  async searchKnowledgeBase(knowledgeBaseId: string, query: string, topK: number) {
    const { embedding } = await this.embeddingService.embedSingle(query);
    return this.knowledgeChunks.searchChunksInKnowledgeBase(
      knowledgeBaseId,
      embedding,
      this.embeddingService.modelName,
      topK,
    );
  }
}
