import { Injectable } from "@nestjs/common";
import type { EnterpriseInvoice, Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";

/** The queries on `enterprise_invoices` (RNX-32). An invoice is only inserted: its amounts and rate are never updated. */
@Injectable()
export class EnterpriseInvoiceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts a request's first invoice (unique per request). */
  create(data: Prisma.EnterpriseInvoiceUncheckedCreateInput, tx?: DbTransaction): Promise<EnterpriseInvoice> {
    return (tx ?? this.prisma).enterpriseInvoice.create({ data });
  }
}
