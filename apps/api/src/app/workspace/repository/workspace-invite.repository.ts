import { Injectable } from "@nestjs/common";
import type { Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";

/** The queries on `workspace_invites` (RX-135). Every method takes the transaction as its optional last argument. */
@Injectable()
export class WorkspaceInviteRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Revokes every pending invite of this (normalized) email in this workspace. */
  revokePendingInvites(workspaceId: string, emailNormalized: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceInvite.updateMany({
      where: {
        workspaceId,
        emailNormalized,
        status: "pending",
      },
      data: { status: "revoked" },
    });
  }

  /** Creates an invite to this workspace, sent by this user. */
  createInvite(
    workspaceId: string,
    invitedById: string,
    data: Pick<Prisma.WorkspaceInviteUncheckedCreateInput, "email" | "emailNormalized" | "tokenHash" | "role" | "expiresAt">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspaceInvite.create({
      data: { workspaceId, ...data, invitedById },
    });
  }

  /** The invite with this token hash, unless its workspace is deleted. */
  findInviteByTokenHash(tokenHash: string, tx?: DbTransaction) {
    // RNX-125: the invite of a deleted workspace is not found (a relation filter: the default filter does not reach it)
    return (tx ?? this.prisma).workspaceInvite.findUnique({
      where: { tokenHash, workspace: { deletedAt: null } },
    });
  }

  /**
   * The invite with this token hash, with its workspace's id, name and avatar, unless its workspace is deleted.
   */
  findInviteWithWorkspaceByTokenHash(tokenHash: string, tx?: DbTransaction) {
    // RNX-125: the invite of a deleted workspace is not found (a relation filter: the default filter does not reach it)
    return (tx ?? this.prisma).workspaceInvite.findUnique({
      where: { tokenHash, workspace: { deletedAt: null } },
      include: {
        workspace: { select: { id: true, name: true, avatar: true } },
      },
    });
  }

  /** The pending invite with this id in this workspace, if there is one. */
  findPendingInvite(inviteId: string, workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceInvite.findFirst({
      where: { id: inviteId, workspaceId, status: "pending" },
    });
  }

  /** The pending invite with this id in this workspace, with its workspace, if there is one. */
  findPendingInviteWithWorkspace(inviteId: string, workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceInvite.findFirst({
      where: { id: inviteId, workspaceId, status: "pending" },
      include: { workspace: true },
    });
  }

  /** The invites of this workspace, newest first (id, email, role, status, expiry and creation time). */
  listInvites(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceInvite.findMany({
      where: { workspaceId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Changes the invite with this id (its status, who accepted it and when, or its token hash). Takes no workspace: the
   * service finds the invite first.
   */
  updateInvite(
    inviteId: string,
    data: Pick<Prisma.WorkspaceInviteUncheckedUpdateInput, "status" | "acceptedById" | "acceptedAt" | "tokenHash">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspaceInvite.update({
      where: { id: inviteId },
      data,
    });
  }
}
