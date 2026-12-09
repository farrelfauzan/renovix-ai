import { Injectable } from "@nestjs/common";
import type { ActiveMemberUpsert } from "../types/active-member-upsert";
import type { CompanyMemberQuery } from "../types/company-member-query";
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

  /**
   * RNX-56 (D610): one active member row of this user in a company workspace of this owner (a live, non-default
   * workspace the owner owns, archived ones included), if there is one. A removed row, a deleted workspace, the
   * default workspace and another owner's workspace do not count. The relation filter names the soft-delete condition.
   */
  findCompanyMember({ ownerUserId, userId }: CompanyMemberQuery, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findFirst({
      where: { userId, status: "active", workspace: { ownerId: ownerUserId, isDefault: false, deletedAt: null } },
      select: { id: true },
    });
  }

  /**
   * RNX-56: the people who are an active member of a company workspace of this owner, the owner left out, each once,
   * with their id, name and email (the transfer and second-admin choices of the chat controls).
   */
  listCompanyMembers(ownerUserId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).workspaceMember.findMany({
      where: { status: "active", userId: { not: ownerUserId }, workspace: { ownerId: ownerUserId, isDefault: false, deletedAt: null } },
      distinct: ["userId"],
      orderBy: { userId: "asc" },
      select: { user: { select: { id: true, name: true, email: true } } },
    });
  }

  /**
   * RNX-56: makes this user an active member with this role of each of these workspaces, one statement: a missing row is
   * created (joined now), an existing one (a removed row too) gets the role and becomes active, keeping its join time.
   * Raw SQL for the upsert of many rows.
   */
  upsertActiveMembers({ workspaceIds, userId, role }: ActiveMemberUpsert, tx: DbTransaction): Promise<number> {
    return tx.$executeRaw`
      INSERT INTO "workspace_members" ("id", "workspace_id", "user_id", "role", "status", "joined_at", "createdAt", "updatedAt")
      SELECT gen_random_uuid()::text, w, ${userId}, ${role}, 'active', now(), now(), now() FROM unnest(${[...workspaceIds]}::text[]) AS w
      ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "role" = EXCLUDED."role", "status" = 'active',
        "joined_at" = COALESCE("workspace_members"."joined_at", EXCLUDED."joined_at"), "updatedAt" = now()`;
  }
}
