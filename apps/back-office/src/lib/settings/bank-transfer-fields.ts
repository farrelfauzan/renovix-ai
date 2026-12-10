import type { BankTransferDetails } from "./bank-transfer-details";

/**
 * The bank-transfer form's fields in screen order, each with its label and the API's length limit (RNX-471; the
 * API's schema stays the authority). `isMultiline` fields are a textarea.
 */
export const BANK_TRANSFER_FIELDS: readonly { readonly key: keyof BankTransferDetails; readonly label: string; readonly maxLength: number; readonly isMultiline?: boolean }[] = [
  { key: "bankName", label: "Bank name", maxLength: 100 },
  { key: "accountNumber", label: "Account number", maxLength: 34 },
  { key: "accountHolder", label: "Account holder", maxLength: 100 },
  { key: "paymentInstructions", label: "Payment instructions", maxLength: 1000, isMultiline: true },
  { key: "invoiceContactLine", label: "Invoice contact line", maxLength: 200 },
];
