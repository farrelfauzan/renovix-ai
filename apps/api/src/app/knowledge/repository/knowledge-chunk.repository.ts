import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { LIVE_KNOWLEDGE_BASE } from "../config/live-knowledge-base";
import { SYSTEM_KNOWLEDGE_SYNC_LOCK_KEY } from "../config/system-knowledge-sync-lock-key";
import type { ChunkSearchRow } from "../types/chunk-search-row";
import type { NewKnowledgeChunk } from "../types/new-knowledge-chunk";
import type { SystemChunkSearchRow } from "../types/system-chunk-search-row";

/**
 * The queries on `knowledge_chunks` (RX-137), with the raw SQL of chunk storage and vector search: the
 * embedding column is `vector(1024)`, which Prisma cannot read or write. Every value goes in as a query
 * parameter. Every method but `insertChunks` takes the transaction as its optional last argument.
 * RNX-27: every chunk stores its embedding model, and every search compares only chunks of the model it is given.
 */
@Injectable()
export class KnowledgeChunkRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** One page of this base's chunks, newest first, without their embeddings. */
  listChunks(knowledgeBaseId: string, limit: number, offset: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeChunk.findMany({
      where: { knowledgeBaseId },
      select: {
        id: true,
        content: true,
        metadata: true,
        tokenCount: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    });
  }

  /** The number of chunks in this base. */
  countChunks(knowledgeBaseId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeChunk.count({ where: { knowledgeBaseId } });
  }

  /** RNX-331: true when one of this user's active, live personal bases (no workspace base) has a chunk; one indexed lookup. */
  async hasPersonalChunks(userId: string, tx?: DbTransaction): Promise<boolean> {
    const found = await (tx ?? this.prisma).knowledgeChunk.findFirst({
      where: { knowledgeBase: { userId, workspaceId: null, active: true, ...LIVE_KNOWLEDGE_BASE } },
      select: { id: true },
    });
    return found !== null;
  }

  /** RNX-331: true when the active, live system knowledge base has a chunk; one lookup. */
  async hasSystemChunks(tx?: DbTransaction): Promise<boolean> {
    const found = await (tx ?? this.prisma).knowledgeChunk.findFirst({
      where: { knowledgeBase: { isSystem: true, active: true, ...LIVE_KNOWLEDGE_BASE } },
      select: { id: true },
    });
    return found !== null;
  }

  /** The chunk with this id, in whatever base: the service checks the base. */
  findChunkById(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeChunk.findUnique({
      where: { id },
    });
  }

  /** Deletes the chunk with this id. */
  deleteChunk(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeChunk.delete({ where: { id } });
  }

  /** The metadata of every chunk in this base. */
  listChunkMetadata(knowledgeBaseId: string, embeddingModel: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeChunk.findMany({
      where: { knowledgeBaseId, embeddingModel },
      select: { metadata: true },
    });
  }

  /**
   * Stores these chunks in this base, all or none, and returns one count per chunk. One INSERT per chunk in
   * one batch transaction (Prisma's array form), as before RX-137: it opens its own transaction and cannot
   * join an open one, so it takes no `tx`. Each chunk records `embeddingModel`, the model that made its vector,
   * and now() as its embedding time (RNX-27).
   */
  insertChunks(knowledgeBaseId: string, embeddingModel: string, chunks: readonly NewKnowledgeChunk[]) {
    return this.prisma.$transaction(
      chunks.map((chunk) => {
        const vector = `[${chunk.embedding.join(",")}]`;
        return this.prisma.$executeRaw`
            INSERT INTO "knowledge_chunks" (id, "knowledgeBaseId", content, metadata, embedding, "tokenCount", "createdAt", embedding_model, embedded_at)
            VALUES (
              gen_random_uuid(),
              ${knowledgeBaseId},
              ${chunk.content},
              ${JSON.stringify(chunk.metadata)}::jsonb,
              ${vector}::vector,
              ${chunk.tokenCount},
              now(),
              ${embeddingModel},
              now()
            )
          `;
      }),
    );
  }

  /** Deletes the chunks of this base that came from the file with this S3 key (metadata.s3Key). */
  deleteChunksOfFile(knowledgeBaseId: string, s3Key: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
        DELETE FROM "knowledge_chunks"
        WHERE "knowledgeBaseId" = ${knowledgeBaseId}
          AND metadata->>'s3Key' = ${s3Key}
      `;
  }

  /**
   * The `topK` chunks of this base closest to `embedding` (cosine distance), closest first; chunks without an
   * embedding, or embedded by another model than `embeddingModel`, are left out, and so is a deleted base (RNX-145).
   */
  searchChunksInKnowledgeBase(
    knowledgeBaseId: string,
    embedding: readonly number[],
    embeddingModel: string,
    topK: number,
    tx?: DbTransaction,
  ) {
    const vector = `[${embedding.join(",")}]`;
    return (tx ?? this.prisma).$queryRaw<ChunkSearchRow[]>`
          SELECT
            kc.id,
            kc.content,
            kc.metadata,
            kc."tokenCount" AS token_count,
            kc."knowledgeBaseId" AS knowledge_base_id,
            1 - (kc.embedding <=> ${vector}::vector) AS similarity
          FROM "knowledge_chunks" kc
          INNER JOIN "knowledge_bases" kb ON kb.id = kc."knowledgeBaseId"
          WHERE kc."knowledgeBaseId" = ${knowledgeBaseId}
            AND kb.deleted_at IS NULL
            AND kc.embedding_model = ${embeddingModel}
            AND kc.embedding IS NOT NULL
          ORDER BY kc.embedding <=> ${vector}::vector
          LIMIT ${topK}
        `;
  }

  /**
   * The `topK` chunks closest to `embedding` across this user's active, live (RNX-145) personal bases (no workspace base),
   * closest first; chunks without an embedding, or embedded by another model than `embeddingModel`, are left out.
   */
  searchPersonalChunks(
    userId: string,
    embedding: readonly number[],
    embeddingModel: string,
    topK: number,
    tx?: DbTransaction,
  ) {
    const vector = `[${embedding.join(",")}]`;
    return (tx ?? this.prisma).$queryRaw<ChunkSearchRow[]>`
        SELECT
          kc.id,
          kc.content,
          kc.metadata,
          kc."tokenCount" AS token_count,
          kc."knowledgeBaseId" AS knowledge_base_id,
          1 - (kc.embedding <=> ${vector}::vector) AS similarity
        FROM "knowledge_chunks" kc
        INNER JOIN "knowledge_bases" kb ON kb.id = kc."knowledgeBaseId"
        WHERE kb."userId" = ${userId}
          AND kb.workspace_id IS NULL
          AND kb.active = true
          AND kb.deleted_at IS NULL
          AND kc.embedding_model = ${embeddingModel}
          AND kc.embedding IS NOT NULL
        ORDER BY kc.embedding <=> ${vector}::vector
        LIMIT ${topK}
      `;
  }

  /**
   * RX-135: the `topK` chunks closest to `embedding` across this workspace's active, live bases, closest first; chunks
   * embedded by another model than `embeddingModel` are left out. The workspace search's SQL as it was in the service.
   */
  searchWorkspaceChunks(
    workspaceId: string,
    embedding: readonly number[],
    embeddingModel: string,
    topK: number,
    tx?: DbTransaction,
  ) {
    const vector = `[${embedding.join(",")}]`;
    return (tx ?? this.prisma).$queryRaw<ChunkSearchRow[]>`
        SELECT
          kc.id,
          kc.content,
          kc.metadata,
          kc."tokenCount" as token_count,
          kc."knowledgeBaseId" as knowledge_base_id,
          1 - (kc.embedding <=> ${vector}::vector) as similarity
        FROM "knowledge_chunks" kc
        JOIN "knowledge_bases" kb ON kb.id = kc."knowledgeBaseId"
        WHERE kb.workspace_id = ${workspaceId}
          AND kb.active = true
          AND kb.deleted_at IS NULL
          AND kc.embedding_model = ${embeddingModel}
        ORDER BY kc.embedding <=> ${vector}::vector
        LIMIT ${topK}
      `;
  }

  /**
   * The `topK` chunks of this base with a similarity to `embedding` of at least `threshold`, closest first; chunks
   * embedded by another model than `embeddingModel` are left out.
   */
  searchSystemChunks(
    knowledgeBaseId: string,
    embedding: readonly number[],
    embeddingModel: string,
    threshold: number,
    topK: number,
    tx?: DbTransaction,
  ) {
    const vector = `[${embedding.join(",")}]`;
    return (tx ?? this.prisma).$queryRaw<SystemChunkSearchRow[]>`
        SELECT
          kc.content,
          1 - (kc.embedding <=> ${vector}::vector) AS similarity
        FROM "knowledge_chunks" kc
        WHERE kc."knowledgeBaseId" = ${knowledgeBaseId}
          AND kc.embedding_model = ${embeddingModel}
          AND kc.embedding IS NOT NULL
          AND 1 - (kc.embedding <=> ${vector}::vector) >= ${threshold}
        ORDER BY kc.embedding <=> ${vector}::vector
        LIMIT ${topK}
      `;
  }

  /**
   * Tries to take the system knowledge base sync lock until the end of `tx` (RNX-27), without waiting: true when this
   * transaction holds it, false when another sync holds it.
   */
  async tryLockSystemKnowledgeSync(tx: DbTransaction): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(${SYSTEM_KNOWLEDGE_SYNC_LOCK_KEY}::bigint) AS locked`;
    return row.locked;
  }

  /**
   * RNX-127 (D490): one page of the distinct file keys (metadata.s3Key) of this knowledge base's chunks, after `afterKey`
   * ("" for the first page), in key order. A chunk without a key has no file. A system base gives none: its keys are
   * the source files of the system knowledge sync, not a user's upload.
   */
  listKnowledgeBaseFileKeys(knowledgeBaseId: string, afterKey: string, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ key: string }[]>`
      SELECT DISTINCT c.metadata->>'s3Key' AS key
      FROM knowledge_chunks c JOIN knowledge_bases kb ON kb.id = c."knowledgeBaseId"
      WHERE kb.id = ${knowledgeBaseId} AND NOT kb.is_system AND c.metadata->>'s3Key' > ${afterKey}
      ORDER BY 1 LIMIT ${limit}`;
  }

  /**
   * RNX-127 (D490): one page of the distinct file keys (metadata.s3Key) of the chunks of this workspace's knowledge bases,
   * deleted or not, after `afterKey` ("" for the first page), in key order. System bases give none.
   */
  listWorkspaceFileKeys(workspaceId: string, afterKey: string, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ key: string }[]>`
      SELECT DISTINCT c.metadata->>'s3Key' AS key
      FROM knowledge_chunks c JOIN knowledge_bases kb ON kb.id = c."knowledgeBaseId"
      WHERE kb.workspace_id = ${workspaceId} AND NOT kb.is_system AND c.metadata->>'s3Key' > ${afterKey}
      ORDER BY 1 LIMIT ${limit}`;
  }

  /** RNX-127: deletes up to `limit` chunks of this knowledge base (the purge, before the base); returns the rows deleted. */
  deleteKnowledgeBaseChunksBatch(knowledgeBaseId: string, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM knowledge_chunks WHERE id IN (
        SELECT id FROM knowledge_chunks WHERE "knowledgeBaseId" = ${knowledgeBaseId} LIMIT ${limit})`;
  }

  /**
   * RNX-127: deletes up to `limit` chunks of the knowledge bases of this workspace, deleted or not (the purge, before the
   * workspace, whose bases then go by ON DELETE CASCADE); returns the rows deleted.
   */
  deleteWorkspaceChunksBatch(workspaceId: string, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM knowledge_chunks WHERE id IN (
        SELECT c.id FROM knowledge_chunks c JOIN knowledge_bases kb ON kb.id = c."knowledgeBaseId"
        WHERE kb.workspace_id = ${workspaceId} LIMIT ${limit})`;
  }
}
