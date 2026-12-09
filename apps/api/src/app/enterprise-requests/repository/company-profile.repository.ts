import { Injectable } from "@nestjs/common";
import type { CompanyProfile } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { CompanyProfileFields } from "../types/company-profile-fields";

/** The queries on `company_profiles` (RNX-32): one profile per request, only inserted. */
@Injectable()
export class CompanyProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts the company profile of this user's new request; an earlier request's profile is never changed. */
  createForUser(userId: string, fields: CompanyProfileFields, tx?: DbTransaction): Promise<CompanyProfile> {
    return (tx ?? this.prisma).companyProfile.create({ data: { ...fields, userId } });
  }
}
