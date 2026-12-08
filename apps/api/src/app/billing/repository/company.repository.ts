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
}
