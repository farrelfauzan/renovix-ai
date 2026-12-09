import { Injectable } from "@nestjs/common";
import type { Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { CompanySeatsQuery } from "../types/company-seats-query";

/** The queries on `workspace_members` (RX-116). Every method takes the transaction as its optional last argument. */
@Injectable()
export class WorkspaceMemberRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** This user's member row in this workspace, whatever its status, if there is one. */
  findMembership(workspaceId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
  }

  /** The active members of this workspace, each with its user's id and email. */
  listActiveMembersWithUser(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findMany({
      where: { workspaceId, status: "active" },
      include: { user: { select: { id: true, email: true } } },
    });
  }

  /** Adds this user to this workspace as its active owner member, joined now. */
  createOwnerMember(workspaceId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.create({
      data: { workspaceId, userId, role: "owner", status: "active", joinedAt: new Date() },
    });
  }

  /** RX-135: the active members of this workspace in join order (first joined first), each with its user's id and email. */
  listActiveMembersInJoinOrder(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findMany({
      where: { workspaceId, status: "active" },
      include: {
        user: { select: { id: true, email: true } },
      },
      orderBy: { joinedAt: "asc" },
    });
  }

  /** RX-135: the member row with this id in this workspace, whatever its status, if there is one. */
  findWorkspaceMember(workspaceId: string, memberId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
    });
  }

  /**
   * RX-135: changes the member row with this id (its role, status or join time). Takes no workspace: the service finds
   * the row in its workspace first.
   */
  updateMember(
    memberId: string,
    data: Pick<Prisma.WorkspaceMemberUncheckedUpdateInput, "role" | "status" | "joinedAt">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).workspaceMember.update({
      where: { id: memberId },
      data,
    });
  }

  /** RX-135: adds this user to this workspace as an active member with this role, joined now. */
  createActiveMember(workspaceId: string, userId: string, role: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.create({
      data: {
        workspaceId,
        userId,
        role,
        status: "active",
        joinedAt: new Date(),
      },
    });
  }

  /**
   * RNX-454 (D615): the seats of the company whose owner is this user: the distinct people who are the owner or an
   * active member of one of the owner's live workspaces, archived ones included and the hidden default one excluded,
   * plus `candidateUserId` when given (the person about to be added; counted once if they already hold a seat).
   * Raw SQL for the count of distinct people across workspaces; the soft-delete condition is written here.
   */
  async countCompanySeats({ ownerUserId, candidateUserId }: CompanySeatsQuery, tx?: DbTransaction): Promise<number> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ seats: number }[]>`
      SELECT COUNT(DISTINCT "person")::int AS "seats" FROM (
        SELECT m."user_id" AS "person"
        FROM "workspace_members" m
        JOIN "workspaces" w ON w."id" = m."workspace_id"
        WHERE w."owner_id" = ${ownerUserId} AND w."is_default" = false AND w."deleted_at" IS NULL
          AND m."status" = 'active'
        UNION ALL SELECT ${ownerUserId}::text
        UNION ALL SELECT ${candidateUserId ?? null}::text
      ) AS "seat_holders"`;
    return rows[0].seats;
  }

  /** RX-135: the number of active members of this workspace. */
  countActiveMembers(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.count({
      where: { workspaceId, status: "active" },
    });
  }
}
