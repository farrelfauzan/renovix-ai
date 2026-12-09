import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { refuseDeleted } from "../../../common/utils/refuse-deleted";
import { ensureDefaultWorkspace } from "./ensure-default-workspace";

/**
 * The queries on `workspaces`. Every method takes the transaction as its optional last argument.
 * RX-141 added the lookup the agent memory needs; RX-135 moved the workspace module's own queries here.
 * RNX-125: PrismaService hides deleted workspaces from top-level reads (VISIBLE_ONLY); the writes by id name
 * `deletedAt: null` themselves, and a write on a deleted workspace is a 404. The relation counts and member lists
 * name their own conditions.
 */
@Injectable()
export class WorkspaceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The id of this owner's workspace with this slug, if there is one (a deleted workspace's slug is free again). */
  findOwnerWorkspaceBySlug(ownerId: string, slug: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findFirst({
      where: { ownerId, slug },
      select: { id: true },
    });
  }

  /** Creates a workspace of this owner, of a channel if given (no member row: the caller adds the owner's). */
  createWorkspace(
    ownerId: string,
    data: Pick<Prisma.WorkspaceUncheckedCreateInput, "name" | "slug" | "description" | "avatar" | "channelId">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspace.create({
      data: { ownerId, ...data },
    });
  }

  /** The workspaces (not the default one, RNX-117) this user is an active member of, newest first, with their active member count. */
  listMemberWorkspaces(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findMany({
      where: {
        isDefault: false,
        members: { some: { userId, status: "active" } },
      },
      include: {
        _count: { select: { members: { where: { status: "active" } } } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * The workspace with this id if it is not a default one (RNX-117) and this user is an active member of it, with its
   * active members (and their email) and the number of its live agents and memories.
   */
  findMemberWorkspaceDetail(workspaceId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findFirst({
      where: {
        id: workspaceId,
        isDefault: false,
        members: { some: { userId, status: "active" } },
      },
      include: {
        members: {
          where: { status: "active" },
          include: { user: { select: { id: true, email: true } } },
        },
        _count: {
          select: {
            agents: { where: { deletedAt: null } },
            memories: { where: { deletedAt: null } },
          },
        },
      },
    });
  }

  /** Changes the workspace with this id; 404 when it is deleted. */
  updateWorkspace(
    workspaceId: string,
    data: Pick<Prisma.WorkspaceUncheckedUpdateInput, "name" | "description" | "avatar">,
    tx?: DbTransaction,
  ) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).workspace.update({
        where: { id: workspaceId, deletedAt: null },
        data,
      }),
      "Workspace not found",
    );
  }

  /** RNX-126: the deleted workspaces this user owns and not past their purge date (RNX-393), newest-deleted first, `take` at most. */
  listDeletedOwnedWorkspaces(ownerId: string, take: number, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findMany({
      where: { ownerId, deletedAt: { gt: cutoff } },
      select: { id: true, name: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
      take,
    });
  }

  /** RNX-126: the id of the deleted workspace with this id, if this user owns it and it is not past its purge date (RNX-393). */
  findDeletedOwnedWorkspace(workspaceId: string, ownerId: string, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findFirst({
      where: { id: workspaceId, ownerId, deletedAt: { gt: cutoff } },
      select: { id: true },
    });
  }

  /**
   * RNX-126: clears the deleted marker of the workspace with this id if this user owns it (its children come back with
   * it); one conditional write. A default workspace is never deleted, so never restored. A workspace past its purge date (RNX-393)
   * counts as none. 404 when there is none.
   */
  restoreWorkspace(workspaceId: string, ownerId: string, cutoff: Date, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).workspace.update({
        where: { id: workspaceId, ownerId, deletedAt: { gt: cutoff }, isDefault: false },
        data: { deletedAt: null, deletedById: null },
        select: { id: true, name: true },
      }),
      "Workspace not found",
    );
  }

  /**
   * Soft-deletes the workspace with this id, by this user (RNX-125): the row and its children stay. A default
   * workspace is never deleted. Returns the workspace; 404 when it is already deleted or a default one.
   */
  softDeleteWorkspace(workspaceId: string, deletedById: string, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).workspace.update({
        where: { id: workspaceId, deletedAt: null, isDefault: false },
        data: { deletedAt: new Date(), deletedById },
      }),
      "Workspace not found",
    );
  }

  /** The id of the workspace of this channel, if it has one. */
  findWorkspaceIdByChannel(channelId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUnique({
      where: { channelId },
      select: { id: true },
    });
  }

  /** Whether the workspace with this id is its owner's default workspace (RNX-117), if it exists and is not deleted (RNX-125). */
  findDefaultFlag(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUnique({
      where: { id: workspaceId },
      select: { isDefault: true },
    });
  }

  /** The id of the workspace with this id if this user owns it (RNX-203). */
  findOwnedWorkspace(workspaceId: string, ownerId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findFirst({
      where: { id: workspaceId, ownerId },
      select: { id: true },
    });
  }

  /** The status of the workspace with this id ("active" | "archived"), if it exists and is not deleted (RNX-260, RNX-125). */
  findWorkspaceStatus(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUnique({
      where: { id: workspaceId },
      select: { status: true },
    });
  }

  /** RX-135: the owner id of the workspace with this id; Prisma's not-found error (P2025) when there is none or it is deleted. */
  findWorkspaceOwnerOrThrow(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { ownerId: true },
    });
  }

  /** RX-135: the workspace with this id; Prisma's not-found error (P2025) when there is none or it is deleted. */
  findWorkspaceOrThrow(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUniqueOrThrow({
      where: { id: workspaceId },
    });
  }

  /** RX-135: the channel id of the workspace with this id, if it exists and is not deleted. */
  findWorkspaceChannelId(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspace.findUnique({
      where: { id: workspaceId },
      select: { channelId: true },
    });
  }

  /**
   * RNX-56: hands every live, non-default workspace of `fromOwnerId` (archived ones included) to `toOwnerId`, one
   * statement in the transfer's transaction; the default workspace and deleted ones stay. Returns the moved ids. Raw SQL
   * for RETURNING; the soft-delete condition is written here.
   */
  async moveCompanyWorkspaces(fromOwnerId: string, toOwnerId: string, tx: DbTransaction): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "workspaces" SET "owner_id" = ${toOwnerId}, "updatedAt" = now()
      WHERE "owner_id" = ${fromOwnerId} AND "is_default" = false AND "deleted_at" IS NULL
      RETURNING "id"`;
    return rows.map((row) => row.id);
  }

  /** This owner's default workspace, created with its owner member row when there is none (RNX-117; race-safe). */
  ensureDefaultWorkspace(ownerId: string, tx?: DbTransaction) {
    return ensureDefaultWorkspace(tx ?? this.prisma, ownerId);
  }

  /** RNX-127: the ids of one page of the workspaces deleted at or before the cutoff (raw SQL: no default filter). */
  listPurgeDueWorkspaceIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM workspaces WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /** RNX-127 (D490): whether the workspace with this id is deleted at or before the cutoff (a plain read, no lock). */
  async isPurgeDueWorkspace(id: string, cutoff: Date, tx?: DbTransaction): Promise<boolean> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM workspaces WHERE id = ${id} AND deleted_at <= ${cutoff}`;
    return rows.length > 0;
  }

  /**
   * RNX-127: locks the workspace with this id until the end of `tx` if it is still deleted at or before the cutoff,
   * skipping it when another transaction holds it (FOR UPDATE SKIP LOCKED). Returns its channel id (null: none), or
   * undefined when this transaction does not hold it.
   */
  async lockPurgeDueWorkspace(id: string, cutoff: Date, tx: DbTransaction): Promise<{ channelId: string | null } | undefined> {
    const rows = await tx.$queryRaw<{ channelId: string | null }[]>`
      SELECT channel_id AS "channelId" FROM workspaces WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED`;
    return rows[0];
  }

  /** RNX-127: whether any workspace, deleted or not, has this channel (workspaces.channel_id is ON DELETE RESTRICT). */
  async hasWorkspaceOfChannel(channelId: string, tx?: DbTransaction): Promise<boolean> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ id: string }[]>`SELECT id FROM workspaces WHERE channel_id = ${channelId}`;
    return rows.length > 0;
  }

  /**
   * RNX-127: hard-deletes the workspace with this id. Its members, invites, memories, knowledge bases, MCP connections
   * and MCP OAuth states go with it (ON DELETE CASCADE); an agent still in it refuses the delete (ON DELETE RESTRICT), so
   * the purge erases its agents first.
   */
  purgeWorkspace(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`DELETE FROM workspaces WHERE id = ${id}`;
  }
}
