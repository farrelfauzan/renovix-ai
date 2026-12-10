import { z } from "zod";
import { isPlainText } from "../utils/is-plain-text";

/** RNX-471: the longest each bank-transfer field may be, in characters (an IBAN is at most 34). */
const MAX_BANK_NAME_LENGTH = 100;
const MAX_ACCOUNT_NUMBER_LENGTH = 34;
const MAX_ACCOUNT_HOLDER_LENGTH = 100;
const MAX_PAYMENT_INSTRUCTIONS_LENGTH = 1000;
const MAX_INVOICE_CONTACT_LINE_LENGTH = 200;

/** One required, trimmed plain-text field of at most `maxLength` characters. */
const plainText = (maxLength: number) => z.string().trim().min(1).max(maxLength).refine(isPlainText, { message: 'plain text only: no "<", ">" or "://"' });

/**
 * RNX-471 (D617): where an Enterprise customer pays the first invoice by bank transfer. Set by staff in Settings (no
 * seeded value, D46); a copy is stored on each invoice when its request is approved.
 */
export const ENTERPRISE_BANK_TRANSFER = z.strictObject({
  bankName: plainText(MAX_BANK_NAME_LENGTH),
  accountNumber: plainText(MAX_ACCOUNT_NUMBER_LENGTH),
  accountHolder: plainText(MAX_ACCOUNT_HOLDER_LENGTH),
  paymentInstructions: plainText(MAX_PAYMENT_INSTRUCTIONS_LENGTH),
  invoiceContactLine: plainText(MAX_INVOICE_CONTACT_LINE_LENGTH),
});
