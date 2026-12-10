import type { Decimal } from "@prisma/client/runtime/client";
import type { EnterpriseInvoice, PackageVersion } from "@generated/prisma/client.js";

/**
 * RNX-465: an approved request's first invoice, ready to be marked paid: the requester (the company's owner), the
 * invoice, its bundle version's pool credits (above zero) and the Enterprise package version the owner's snapshot copies.
 */
export type PayableEnterpriseInvoice = {
  readonly ownerUserId: string;
  readonly invoice: EnterpriseInvoice;
  readonly poolCredits: Decimal;
  readonly packageVersion: PackageVersion;
};
