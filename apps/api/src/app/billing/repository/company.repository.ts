import { Injectable } from "@nestjs/common";
import type { Company } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";

/** The queries on `companies` (RNX-31): an Enterprise company and its owner. */
@Injectable()
export class CompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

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
