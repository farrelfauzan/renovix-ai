import { Injectable } from "@nestjs/common";
import type { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * The queries on `workspace_memories` (RX-141). Every method takes the transaction as its optional last
 * argument. `updateWorkspaceMemory` writes by id and takes no workspace: the service found the row with
 * `findActiveWorkspaceMemoryContaining` first, as before.
 */
@Injectable()
export class WorkspaceMemoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The active memories of this workspace, the most confident first, `take` of them. */
  listActiveWorkspaceMemories(workspaceId: string, take: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMemory.findMany({
      where: { workspaceId, status: "active" },
      orderBy: { confidence: "desc" },
      take,
    });
  }

  /** The active memory of this workspace whose text contains this snippet, if there is one. */
  findActiveWorkspaceMemoryContaining(workspaceId: string, snippet: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMemory.findFirst({
      where: { workspaceId, content: { contains: snippet }, status: "active" },
    });
  }

  /** Changes the workspace memory with this id. */
  updateWorkspaceMemory(
    id: string,
    data: Prisma.WorkspaceMemoryUncheckedUpdateInput,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspaceMemory.update({
      where: { id },
      data,
    });
  }

  /** Stores a memory of this workspace. */
  createWorkspaceMemory(
    workspaceId: string,
    data: Omit<Prisma.WorkspaceMemoryUncheckedCreateInput, "workspaceId">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspaceMemory.create({
      data: { workspaceId, ...data },
    });
  }

  /**
   * RNX-127: the ids of one page of the workspace memories deleted at or before the cutoff, whatever their workspace
   * (raw SQL: no default filter).
   */
  listPurgeDueWorkspaceMemoryIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM workspace_memories WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /**
   * RNX-127: deletes the workspace memory with this id if it is still deleted at or before the cutoff and no other
   * transaction holds it (FOR UPDATE SKIP LOCKED). Returns the rows deleted, 0 or 1.
   */
  deletePurgeDueWorkspaceMemory(id: string, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM workspace_memories WHERE id IN (
        SELECT id FROM workspace_memories WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED)`;
  }
}
