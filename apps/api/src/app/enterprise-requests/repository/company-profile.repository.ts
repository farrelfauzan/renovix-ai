import { Injectable } from "@nestjs/common";
import type { CompanyProfile } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { CompanyProfileFields } from "../types/company-profile-fields";

/** The queries on `company_profiles` (RNX-32): one profile per user. */
@Injectable()
export class CompanyProfileRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates this user's company profile, or overwrites its form fields when the user has one. */
  upsertForUser(userId: string, fields: CompanyProfileFields, tx?: DbTransaction): Promise<CompanyProfile> {
    return (tx ?? this.prisma).companyProfile.upsert({ where: { userId }, create: { ...fields, userId }, update: fields });
  }
}
