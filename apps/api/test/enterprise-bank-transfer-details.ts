import type { EnterpriseBankTransfer } from "../src/app/offers/types/enterprise-bank-transfer";

/** RNX-471: made-up bank-transfer details for a spec; never a real account. */
export const BANK_TRANSFER_DETAILS: EnterpriseBankTransfer = {
  bankName: "Bank Example",
  accountNumber: "0000-1111-2222",
  accountHolder: "PT Renovix Example",
  paymentInstructions: "Transfer the invoice amount, then email the transfer receipt.",
  invoiceContactLine: "billing@example.test",
};
