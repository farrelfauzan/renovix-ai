import { randomUUID } from "node:crypto";
import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { Company } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { COMPANY_MESSAGES } from "../../company/config/company-messages";
import type { CompanyOwnershipChange } from "../types/company-ownership-change";
import type { RawQueryErrorMeta } from "../types/raw-query-error-meta";

/** RNX-56: the people of a company the chat controls show (no other user field leaves the API). */
const COMPANY_PERSON = { select: { id: true, name: true, email: true } } as const;
/** Postgres's unique_violation, as the driver adapter reports it for raw SQL (P2010, RawQueryErrorMeta). */
const UNIQUE_VIOLATION = "23505";

/** The queries on `companies` (RNX-31): an Enterprise company, its owner and (RNX-56) its second admin. */
@Injectable()
export class CompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** RNX-56: the company with this id, if there is one (the company-role check reads only this row). */
  findCompany(companyId: string, tx?: DbTransaction): Promise<Company | null> {
    return (tx ?? this.prisma).company.findUnique({ where: { id: companyId } });
  }

  /** RNX-56: the company this user owns or is the second admin of, if any, with its owner and second admin. */
  findManagedCompany(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).company.findFirst({
      where: { OR: [{ ownerUserId: userId }, { secondAdminUserId: userId }] },
      include: { owner: COMPANY_PERSON, secondAdmin: COMPANY_PERSON },
    });
  }

  /**
   * RNX-56: moves the company from `fromUserId` to `toUserId`, one conditional update: only while `fromUserId` still
   * owns it and the actor is still its owner or second admin, so a stale actor or a second transfer racing this one
   * changes nothing. The second admin is cleared when they are the new owner (the CHECK forbids both roles). Raw SQL
   * for the CASE. Returns the number of rows changed (0 or 1).
   */
  transferOwnership({ companyId, fromUserId, toUserId, actorUserId }: CompanyOwnershipChange, tx: DbTransaction): Promise<number> {
    return this.refuseManagedElsewhere(() => tx.$executeRaw`
      UPDATE "companies" SET "owner_user_id" = ${toUserId},
        "second_admin_user_id" = CASE WHEN "second_admin_user_id" = ${toUserId} THEN NULL ELSE "second_admin_user_id" END
      WHERE "id" = ${companyId} AND "owner_user_id" = ${fromUserId}
        AND (${actorUserId} = "owner_user_id" OR ${actorUserId} = "second_admin_user_id")`);
  }

  /**
   * RNX-56 (D591): makes this user the company's second admin, only while this owner owns it and it has none, one
   * conditional update, so of two concurrent adds one wins. Returns the number of rows changed (0 or 1).
   */
  async setSecondAdmin(companyId: string, ownerUserId: string, userId: string, tx?: DbTransaction): Promise<number> {
    const { count } = await this.refuseManagedElsewhere(() =>
      (tx ?? this.prisma).company.updateMany({
        where: { id: companyId, ownerUserId, secondAdminUserId: null },
        data: { secondAdminUserId: userId },
      }),
    );
    return count;
  }

  /** RNX-56: removes the company's second admin while this owner owns it. Returns the number of rows changed (0 or 1). */
  async clearSecondAdmin(companyId: string, ownerUserId: string, tx?: DbTransaction): Promise<number> {
    const { count } = await (tx ?? this.prisma).company.updateMany({
      where: { id: companyId, ownerUserId },
      data: { secondAdminUserId: null },
    });
    return count;
  }

  /**
   * RNX-56: runs a write that names a company's owner or second admin; a unique violation (that person already owns, or
   * is the second admin of, another company: two companies racing for them) becomes a 409. Other errors pass through.
   */
  private async refuseManagedElsewhere<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      const rawCode = (err as { meta?: RawQueryErrorMeta }).meta?.driverAdapterError?.cause?.originalCode;
      const isUnique = err instanceof Prisma.PrismaClientKnownRequestError && (err.code === "P2002" || (err.code === "P2010" && rawCode === UNIQUE_VIOLATION));
      if (isUnique) throw new ConflictException(COMPANY_MESSAGES.managesOtherCompany);
      throw err;
    }
  }

  /**
   * The company whose owner owns this live workspace, if there is one: one query through the owner's workspaces (a
   * relation filter, so the soft-delete condition is written here, RNX-125).
   */
  findWorkspaceOwnerCompany(workspaceId: string, tx?: DbTransaction): Promise<Company | null> {
    return (tx ?? this.prisma).company.findFirst({
      where: { owner: { ownedWorkspaces: { some: { id: workspaceId, deletedAt: null } } } },
    });
  }

  /**
   * RNX-465: the company this user owns, created when there is none, with its row locked until the transaction ends
   * (INSERT ... ON CONFLICT DO UPDATE locks the existing row too), so two activations for the same owner run one at a
   * time. Raw SQL: Prisma's upsert does not promise the single statement.
   */
  async upsertOwnerCompany(ownerUserId: string, tx: DbTransaction): Promise<Company> {
    const rows = await tx.$queryRaw<Company[]>`
      INSERT INTO "companies" ("id", "owner_user_id") VALUES (${randomUUID()}, ${ownerUserId})
      ON CONFLICT ("owner_user_id") DO UPDATE SET "owner_user_id" = EXCLUDED."owner_user_id"
      RETURNING "id", "owner_user_id" AS "ownerUserId", "second_admin_user_id" AS "secondAdminUserId"`;
    return rows[0];
  }

  /**
   * RNX-454: the company this user owns, if there is one, with its row locked until the transaction ends, so the seat
   * count and the member write of one add run one at a time per company across the API containers. Raw SQL: Prisma
   * has no SELECT ... FOR UPDATE.
   */
  async lockOwnerCompany(ownerUserId: string, tx: DbTransaction): Promise<Company | null> {
    const rows = await tx.$queryRaw<Company[]>`
      SELECT "id", "owner_user_id" AS "ownerUserId" FROM "companies" WHERE "owner_user_id" = ${ownerUserId} FOR UPDATE`;
    return rows[0] ?? null;
  }
}
