import { Injectable } from "@nestjs/common";
import { Prisma, type EnterpriseRequest } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { EnterpriseRequestDecision } from "../types/enterprise-request-decision";
import type { EnterpriseRequestListQuery } from "../types/enterprise-request-list-query";
import type { EnterpriseRequestListRow } from "../types/enterprise-request-list-row";
import type { EnterpriseRequestWithRelations } from "../types/enterprise-request-with-relations";

/** The queries on `enterprise_requests` (RNX-32). A request leaves `submitted` only through decideIfSubmitted. */
@Injectable()
export class EnterpriseRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts a request (status `submitted`). */
  create(data: Prisma.EnterpriseRequestUncheckedCreateInput, tx?: DbTransaction): Promise<EnterpriseRequest> {
    return (tx ?? this.prisma).enterpriseRequest.create({ data });
  }

  /** The request with this id, if it exists. */
  findById(id: string, tx?: DbTransaction): Promise<EnterpriseRequest | null> {
    return (tx ?? this.prisma).enterpriseRequest.findUnique({ where: { id } });
  }

  /** The request with this id, with its company profile, proposed bundle version (and bundle name) and invoice. */
  findWithRelations(id: string, tx?: DbTransaction): Promise<EnterpriseRequestWithRelations | null> {
    return (tx ?? this.prisma).enterpriseRequest.findUnique({
      where: { id },
      include: { companyProfile: true, proposedBundleVersion: { include: { bundle: { select: { name: true } } } }, invoice: true },
    });
  }

  /**
   * One page of requests, newest first, with the review flags, in ONE query (Q9): the page's rows, the work email's
   * domain and whether it equals the sign-up email's, and the number of users who signed up with that domain, grouped
   * once for the whole page (users_email_domain_idx serves the lookup).
   */
  findListRows(query: EnterpriseRequestListQuery, tx?: DbTransaction): Promise<EnterpriseRequestListRow[]> {
    const statusCondition = query.status === undefined ? Prisma.sql`TRUE` : Prisma.sql`er."status" = CAST(${query.status} AS "EnterpriseRequestStatus")`;
    return (tx ?? this.prisma).$queryRaw<EnterpriseRequestListRow[]>`
      WITH page AS (
        SELECT er."id", er."status"::text AS "status", er."created_at" AS "createdAt", cp."company_name" AS "companyName",
          lower(split_part(cp."work_email", '@', 2)) AS "workEmailDomain",
          lower(split_part(u."email", '@', 2)) AS "signUpDomain"
        FROM "enterprise_requests" er
        JOIN "company_profiles" cp ON cp."id" = er."company_profile_id"
        JOIN "users" u ON u."id" = er."user_id"
        WHERE ${statusCondition}
        ORDER BY er."created_at" DESC, er."id" DESC
        LIMIT ${query.limit} OFFSET ${query.offset}
      ), domains AS (
        SELECT lower(split_part(u."email", '@', 2)) AS "domain", count(*)::int AS "signUps"
        FROM "users" u
        WHERE lower(split_part(u."email", '@', 2)) IN (SELECT "workEmailDomain" FROM page)
        GROUP BY 1
      )
      SELECT page."id", page."status", page."createdAt", page."companyName", page."workEmailDomain",
        page."workEmailDomain" = page."signUpDomain" AS "domainMatchesSignUp",
        COALESCE(domains."signUps", 0) AS "sameDomainSignUps"
      FROM page LEFT JOIN domains ON domains."domain" = page."workEmailDomain"
      ORDER BY page."createdAt" DESC, page."id" DESC`;
  }

  /**
   * Writes a decision on the request only while it is `submitted` (one conditional UPDATE): true when it was, false when
   * it is unknown or already decided (nothing is written then).
   */
  async decideIfSubmitted(id: string, decision: EnterpriseRequestDecision, tx?: DbTransaction): Promise<boolean> {
    const { count } = await (tx ?? this.prisma).enterpriseRequest.updateMany({ where: { id, status: "submitted" }, data: decision });
    return count === 1;
  }
}
