import { Injectable } from "@nestjs/common";
import type { GuardrailViolation, Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";

/** The queries on `guardrail_violations` (RNX-142): the violations ViolationTrackerService records for analytics. */
@Injectable()
export class GuardrailViolationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores one violation row and returns it. */
  create(data: Prisma.GuardrailViolationUncheckedCreateInput, tx?: DbTransaction): Promise<GuardrailViolation> {
    return (tx ?? this.prisma).guardrailViolation.create({ data });
  }
}
