import type { z } from "zod";
import type { ENTERPRISE_BANK_TRANSFER } from "../config/enterprise-bank-transfer";

/** RNX-471: the bank-transfer details of an Enterprise invoice, as the `enterpriseBankTransfer` setting holds them. */
export type EnterpriseBankTransfer = z.infer<typeof ENTERPRISE_BANK_TRANSFER>;
