import { Injectable } from "@nestjs/common";
import type { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { refuseDeleted } from "../../../common/utils/refuse-deleted";

/**
 * The queries on `knowledge_bases` (RX-137, RX-133). Every method takes the transaction as its optional last argument.
 * RNX-145: PrismaService hides deleted knowledge bases from top-level reads (VISIBLE_ONLY); the writes by id name
 * `deletedAt: null` themselves.
 */
@Injectable()
export class KnowledgeBaseRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates a personal knowledge base of this user. */
  createPersonalKnowledgeBase(
    userId: string,
    name: string,
    description: string | null,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).knowledgeBase.create({
      data: {
        userId,
        name,
        description,
      },
    });
  }

  /** RX-135: creates a knowledge base of this workspace, by this user. */
  createWorkspaceKnowledgeBase(
    workspaceId: string,
    userId: string,
    name: string,
    description: string | null,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).knowledgeBase.create({
      data: {
        workspaceId,
        userId,
        name,
        description,
      },
    });
  }

  /** RX-135: the active knowledge bases of this workspace, newest first, each with its number of chunks. */
  listActiveWorkspaceKnowledgeBases(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findMany({
      where: { workspaceId, active: true },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { chunks: true } } },
    });
  }

  /** This user's personal knowledge bases (no workspace base), newest first, each with its number of chunks. */
  listPersonalKnowledgeBases(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findMany({
      where: { userId, workspaceId: null },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { chunks: true } } },
    });
  }

  /**
   * The knowledge base with this id, with its number of chunks, whoever owns it: the service tells "not
   * found" from "not yours" (404 or 403) from the row.
   */
  findKnowledgeBaseWithChunkCount(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findUnique({
      where: { id },
      include: { _count: { select: { chunks: true } } },
    });
  }

  /** The knowledge base with this id, whoever owns it; the caller checks the owner (RX-133). */
  findKnowledgeBaseById(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findUnique({
      where: { id },
    });
  }

  /** Updates the live knowledge base with this id; 404 when it is deleted (RNX-145). */
  updateKnowledgeBase(
    id: string,
    data: Prisma.KnowledgeBaseUpdateInput,
    tx?: DbTransaction,
  ) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).knowledgeBase.update({
        where: { id, deletedAt: null },
        data,
      }),
      "Knowledge base not found",
    );
  }

  /**
   * Soft-deletes the live knowledge base with this id, by this user (RNX-145): the row, its chunks and its agent links
   * stay. Returns the knowledge base; 404 when it is already deleted.
   */
  softDeleteKnowledgeBase(id: string, deletedById: string, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).knowledgeBase.update({
        where: { id, deletedAt: null },
        data: { deletedAt: new Date(), deletedById },
      }),
      "Knowledge base not found",
    );
  }

  /** RNX-126: this user's deleted personal knowledge bases (no workspace base), newest-deleted first, `take` at most; none past its purge date (RNX-393). */
  listDeletedPersonalKnowledgeBases(userId: string, take: number, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findMany({
      where: { userId, workspaceId: null, deletedAt: { gt: cutoff } },
      select: { id: true, name: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
      take,
    });
  }

  /** RNX-126: restores this user's deleted personal knowledge base with this id and not past its purge date (RNX-393); one conditional write, 404 when there is none. */
  restorePersonalKnowledgeBase(id: string, userId: string, cutoff: Date, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).knowledgeBase.update({
        where: { id, userId, workspaceId: null, deletedAt: { gt: cutoff } },
        data: { deletedAt: null, deletedById: null },
        select: { id: true, name: true },
      }),
      "Knowledge base not found",
    );
  }

  /** RNX-126: the deleted knowledge bases of this workspace not past their purge date (RNX-393), newest-deleted first, `take` at most. */
  listDeletedWorkspaceKnowledgeBases(workspaceId: string, take: number, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findMany({
      where: { workspaceId, deletedAt: { gt: cutoff } },
      select: { id: true, name: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
      take,
    });
  }

  /** RNX-126: restores the deleted knowledge base with this id of this workspace and not past its purge date (RNX-393); one conditional write, 404 when there is none. */
  restoreWorkspaceKnowledgeBase(id: string, workspaceId: string, cutoff: Date, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).knowledgeBase.update({
        where: { id, workspaceId, deletedAt: { gt: cutoff } },
        data: { deletedAt: null, deletedById: null },
        select: { id: true, name: true },
      }),
      "Knowledge base not found",
    );
  }

  /** The system knowledge base, active or not, if there is one. */
  findSystemKnowledgeBase(tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findFirst({
      where: { isSystem: true },
    });
  }

  /** The system knowledge base if it is active. */
  findActiveSystemKnowledgeBase(tx?: DbTransaction) {
    return (tx ?? this.prisma).knowledgeBase.findFirst({
      where: { isSystem: true, active: true },
    });
  }

  /** Creates the system knowledge base, active. */
  createSystemKnowledgeBase(
    name: string,
    description: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).knowledgeBase.create({
      data: {
        name,
        description,
        isSystem: true,
        active: true,
      },
    });
  }

  /** RNX-127: the ids of one page of the knowledge bases deleted at or before the cutoff (raw SQL: no default filter). */
  listPurgeDueKnowledgeBaseIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM knowledge_bases WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /** RNX-127 (D490): whether the knowledge base with this id is deleted at or before the cutoff (a plain read, no lock). */
  async isPurgeDueKnowledgeBase(id: string, cutoff: Date, tx?: DbTransaction): Promise<boolean> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM knowledge_bases WHERE id = ${id} AND deleted_at <= ${cutoff}`;
    return rows.length > 0;
  }

  /**
   * RNX-127: locks the knowledge base with this id until the end of `tx` if it is still deleted at or before the cutoff,
   * skipping it when another transaction holds it (FOR UPDATE SKIP LOCKED). True when this transaction holds it.
   */
  async lockPurgeDueKnowledgeBase(id: string, cutoff: Date, tx: DbTransaction): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM knowledge_bases WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED`;
    return rows.length > 0;
  }

  /** RNX-127: hard-deletes the knowledge base with this id; chunks still left go with it (ON DELETE CASCADE). */
  purgeKnowledgeBase(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`DELETE FROM knowledge_bases WHERE id = ${id}`;
  }
}
