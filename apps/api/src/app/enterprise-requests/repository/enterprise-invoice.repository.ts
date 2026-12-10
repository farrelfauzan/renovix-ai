import { Injectable } from "@nestjs/common";
import type { EnterpriseInvoice, Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { EnterpriseInvoicePayment } from "../types/enterprise-invoice-payment";

/**
 * The queries on `enterprise_invoices` (RNX-32). An invoice's amounts and rate are never updated; its payment columns
 * are set once, by markPaidIfUnpaid (RNX-465).
 */
@Injectable()
export class EnterpriseInvoiceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Inserts a request's first invoice (unique per request). */
  create(data: Prisma.EnterpriseInvoiceUncheckedCreateInput, tx?: DbTransaction): Promise<EnterpriseInvoice> {
    return (tx ?? this.prisma).enterpriseInvoice.create({ data });
  }

  /**
   * RNX-465: writes the payment on the invoice only while it is unpaid (one conditional UPDATE, WHERE paid_at IS NULL):
   * true when it was, false when it is unknown or already paid (nothing is written then).
   */
  async markPaidIfUnpaid(id: string, payment: EnterpriseInvoicePayment, tx: DbTransaction): Promise<boolean> {
    const { count } = await tx.enterpriseInvoice.updateMany({ where: { id, paidAt: null }, data: payment });
    return count === 1;
  }
}
